// Google AI Pro via `agy acp`: registered on Pi with registerNativeProvider so chat code stays unaware of ACP.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { say } from '../server/http.mjs';
import { FALLBACK_MODELS, PROVIDER_ID, PROVIDER_NAME, cleanText, extractLoginUrl, findAgy, isolatedEnv, makeModel, parseIdentity, runAgyAuth } from './gemini-pro/auth.mjs';
import { ModelTrouble } from './session.mjs';
import { ZERO_USAGE, contextOf, createSink, formatModels, handoffContext, turnsOfPrompt } from './gemini-pro/stream.mjs';
import { AcpClient, BRIDGE_NAME, McpBridge, decidePermission } from './gemini-pro/transport.mjs';

const { createAssistantMessageEventStream } = await import('@earendil-works/pi-ai');
export { PROVIDER_ID, PROVIDER_NAME, makeModel, FALLBACK_MODELS, findAgy, isolatedEnv, extractLoginUrl, parseIdentity, turnsOfPrompt, AcpClient };

const COALESCE_MS = 35, MAX_REFUSALS = 2, MODEL_TTL_MS = 5 * 60_000, STATUS_TTL_MS = 60_000;
const NO_TOOL_REPLY = 'The tool you called is not available here and did not run. Do not call it again. Go on without it and give the whole answer now.';

/** What agy keeps of its conversations. */
const TALKS = ['conversations', 'conversation_summaries.db', 'brain', 'annotations', 'implicit', 'media_cas'];
async function carryTalks(from, to) {
    const [old, now] = [from, to].map(home => path.join(home, '.gemini', 'antigravity-cli'));
    await fsp.mkdir(now, { recursive: true, mode: 0o700 });
    for (const name of TALKS) if (fs.existsSync(path.join(old, name))) { await fsp.rm(path.join(now, name), { recursive: true, force: true }); await fsp.rename(path.join(old, name), path.join(now, name)); }
}

/** The last picture an answer links to that lies in the folder of its own conversation and is not one of `before`: an answer may name those too. */
function pictureIn(answer, folder, before) {
    return [...answer.matchAll(/file:\/\/\/[^\s)<>"']+\.(?:png|jpe?g|webp)/giu)].map(([url]) => fileURLToPath(url)).findLast(file => path.resolve(file).startsWith(folder + path.sep) && !before.has(path.basename(file)));
}

/** Creates the Google AI Pro provider bound to `folder` (`agy` home, `linked` marker, and ACP runtime). */
export function createGeminiPro({ folder, command, authCommand, clientFactory } = {}) {
    const home = path.resolve(folder), marker = path.join(home, 'linked');
    const bridge = new McpBridge();
    let client = null, sessionId = null, sessionCwd = null, toolsSig = '', sysSig = '', configOpts = [], availModels = [], currentModel = null, currentLevel = null;
    let syncedIndex = null, activeTurn = null, unsub = null, allowTools = true, toolRefused = false;
    let statusCache = null, modelCache = null, models = FALLBACK_MODELS;
    const listeners = new Set();

    const makeClient = cwd => (clientFactory || (opts => new AcpClient(opts)))({ cwd, home, command, onExit: () => { cancelTurn('ACP exited'); sessionId = null; } });
    const cancelTurn = reason => { const turn = activeTurn; activeTurn = null; turn?.cancel(reason); bridge.rejectAll(new Error(reason || 'Cancelled')); };

    async function isLinked({ signal } = {}) {
        let mark, mtimeMs;
        try { const [st, raw] = await Promise.all([fsp.stat(marker), fsp.readFile(marker, 'utf8')]); mark = raw.trim(); mtimeMs = st.mtimeMs; }
        catch { statusCache = null; return false; }
        if (!mark || (!authCommand && !findAgy(command))) return false;
        if (statusCache && statusCache.mark === mark && statusCache.mtimeMs === mtimeMs && statusCache.expires > Date.now()) return statusCache.ok;
        try {
            const identity = await runAgyAuth('status', home, { binary: authCommand || command, signal });
            const ok = Boolean(identity && identity === mark);
            statusCache = { mark, mtimeMs, ok, expires: Date.now() + STATUS_TTL_MS };
            return ok;
        } catch { return false; }
    }

    function ingestConfig(options) {
        configOpts = options;
        currentModel = options.find(o => o.id === 'model' || o.category === 'model')?.currentValue || currentModel;
        currentLevel = options.find(o => o.id === 'thought_level' || o.category === 'thought_level')?.currentValue || currentLevel;
    }

    async function ensureSession({ cwd, systemPrompt, tools, signal }) {
        allowTools = tools.length > 0;
        const sig = tools.map(t => t.name).sort().join(','), sysKey = systemPrompt.trim();
        if (allowTools) { bridge.tools = tools; await bridge.start(); } else await bridge.stop();
        if (!client?.alive) {
            unsub?.(); sessionId = null; syncedIndex = null;
            client = makeClient(cwd);
            client.onPermission = params => {
                const verdict = decidePermission(params, { bridgeName: BRIDGE_NAME, agyHome: home, allowTools });
                if (verdict.outcome.outcome === 'cancelled') toolRefused = true;
                return verdict;
            };
            const fn = n => { if (n?.update?.sessionUpdate === 'config_option_update' && Array.isArray(n.update.configOptions)) ingestConfig(n.update.configOptions); for (const l of listeners) l(n); };
            client.listeners.add(fn); unsub = () => client?.listeners.delete(fn);
            await client.start(signal);
        }
        if (sessionId && sessionCwd === cwd && toolsSig === sig && sysSig === sysKey) return { client, sessionId, fresh: false };
        if (sessionId && client.alive) await client.closeSession(sessionId);
        const sysAppend = [systemPrompt.trim(), allowTools ? `Reader native tools are connected on the MCP server "${BRIDGE_NAME}": ${tools.map(t => t.name).join(', ')}. Call each as mcp_${BRIDGE_NAME}_<name>.` : 'Tools are disabled. Answer directly.'].filter(Boolean).join('\n\n');
        const created = await client.newSession({ cwd, mcpServers: allowTools && bridge.config ? [bridge.config] : [], _meta: { antigravity: { eagerMcpServers: [BRIDGE_NAME], systemPrompt: { append: sysAppend } } } }, signal);
        sessionId = created.sessionId; sessionCwd = cwd; toolsSig = sig; sysSig = sysKey;
        availModels = created.models?.availableModels || [];
        if (Array.isArray(created.configOptions)) ingestConfig(created.configOptions);
        if (!currentModel && created.models?.currentModelId) currentModel = created.models.currentModelId;
        models = formatModels(created);
        modelCache = { models, expires: Date.now() + MODEL_TTL_MS };
        return { client, sessionId, fresh: true };
    }

    async function syncModel(modelId, level, signal) {
        if (!client?.alive || !sessionId) return;
        const modelOpt = configOpts.find(o => o.id === 'model' || o.category === 'model');
        if (modelOpt?.options?.length) {
            const values = modelOpt.options.map(o => o.value), target = [level && `${modelId}-${level}`, modelId].find(c => c && values.includes(c)) || values[0];
            if (target !== currentModel) {
                const res = await client.setConfigOption(sessionId, modelOpt.id, target, signal);
                if (Array.isArray(res?.configOptions)) ingestConfig(res.configOptions);
                currentModel = target;
            }
            const tOpt = configOpts.find(o => o.id === 'thought_level' || o.category === 'thought_level');
            if (tOpt && level && tOpt.options?.some(o => o.value === level) && level !== currentLevel) {
                const res = await client.setConfigOption(sessionId, tOpt.id, level, signal);
                if (Array.isArray(res?.configOptions)) ingestConfig(res.configOptions);
                currentLevel = level;
            }
            return;
        }
        const availIds = new Set(availModels.map(m => m.modelId));
        const target = (level && availIds.has(`${modelId}-${level}`)) ? `${modelId}-${level}` : availIds.has(modelId) ? modelId : (availModels[0]?.modelId || modelId);
        if (target && target !== currentModel) { await client.setModel(sessionId, target, signal); currentModel = target; }
    }

    const streamSimple = (model, context, options) => {
        const stream = createAssistantMessageEventStream();
        void (async () => {
            const output = { role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id, usage: { ...ZERO_USAGE }, stopReason: 'stop', timestamp: Date.now() };
            let resolveWait, onAbort;
            const sink = createSink(stream, output, () => resolveWait?.());
            const attachAbort = fn => {
                if (!options?.signal) return false;
                onAbort = fn;
                if (options.signal.aborted) { fn(); return true; }
                options.signal.addEventListener('abort', onAbort, { once: true }); return false;
            };
            try {
                if (!await isLinked({ signal: options?.signal })) throw new Error('Google AI Pro is not signed in.');
                const messages = Array.isArray(context?.messages) ? context.messages : [], trailing = [];
                for (let i = messages.length - 1; i >= 0 && messages[i].role === 'toolResult'; i--) trailing.unshift(messages[i]);
                if (activeTurn && trailing.length) {
                    const matched = trailing.map(msg => ({ pending: activeTurn.suspended.get(msg.toolCallId), msg })).filter(x => x.pending);
                    if (matched.length) {
                        stream.push({ type: 'start', partial: output });
                        const wait = new Promise(resolve => { resolveWait = resolve; });
                        if (attachAbort(() => { cancelTurn('Aborted'); sink.onError(new Error('Aborted'), true); })) return;
                        activeTurn.sink = { ...sink, onTools: c => sink.onTools(activeTurn, c) };
                        for (const { pending, msg } of matched) {
                            activeTurn.suspended.delete(msg.toolCallId);
                            const content = (msg.content || []).map(item => item.type === 'text' ? { type: 'text', text: cleanText(item.text) } : item.type === 'image' && item.data ? { type: 'image', data: item.data, mimeType: item.mimeType } : null).filter(Boolean);
                            pending.resolve({ content: content.length ? content : [{ type: 'text', text: msg.isError ? 'Tool failed.' : '(no output)' }], isError: Boolean(msg.isError) });
                        }
                        await wait; return;
                    }
                }
                if (activeTurn) cancelTurn('Superseded');
                const lastUserIdx = messages.findLastIndex(m => m?.role === 'user');
                if (lastUserIdx < 0) throw new Error('Missing user message');
                if (sessionId && syncedIndex != null && lastUserIdx <= syncedIndex) { cancelTurn('Reset'); await client?.closeSession(sessionId); sessionId = null; }
                const { systemPrompt: sys, tools } = contextOf(messages);
                const ensured = await ensureSession({ cwd: process.cwd(), systemPrompt: sys, tools, signal: options?.signal });
                await syncModel(model.id, options?.reasoning, options?.signal);

                const lastUser = messages[lastUserIdx], promptBlocks = [];
                if (typeof lastUser.content === 'string') { if (lastUser.content.trim()) promptBlocks.push({ type: 'text', text: cleanText(lastUser.content) }); }
                else if (Array.isArray(lastUser.content)) for (const item of lastUser.content) {
                    if (item?.type === 'text' && item.text) promptBlocks.push({ type: 'text', text: cleanText(item.text) });
                    else if (item?.type === 'image' && item.data && item.mimeType) promptBlocks.push({ type: 'image', data: item.data, mimeType: item.mimeType });
                }
                if (!promptBlocks.length) promptBlocks.push({ type: 'text', text: '' });
                if (ensured.fresh && lastUserIdx > 0) { const handoff = handoffContext(messages, lastUserIdx); if (handoff) promptBlocks.unshift({ type: 'text', text: handoff }); }

                stream.push({ type: 'start', partial: output });
                const suspended = new Map(); let queued = [], timer = null, handingOver = false, cancelled = false, cleaned = false;
                const controller = { suspended, sink: { ...sink, onTools: c => sink.onTools(controller, c) }, cancel: reason => { cancelled = true; const err = new Error(reason || 'Aborted'); for (const p of [...suspended.values(), ...queued]) p.reject(err); suspended.clear(); queued = []; ensured.client.cancel(ensured.sessionId); cleanup(); } };
                const flush = () => { clearTimeout(timer); timer = null; if (queued.length && controller.sink) { const batch = queued; queued = []; controller.sink.onTools(batch); } };
                const listen = n => {
                    if (n.sessionId !== ensured.sessionId || handingOver) return;
                    const u = n.update;
                    if (u.sessionUpdate === 'agent_thought_chunk' && typeof u.content?.text === 'string') controller.sink?.onThinking(cleanText(u.content.text));
                    else if (u.sessionUpdate === 'agent_message_chunk' && typeof u.content?.text === 'string') { if (u.content.text.trim()) toolRefused = false; controller.sink?.onText(cleanText(u.content.text)); }
                };
                const cleanup = () => { if (cleaned) return; cleaned = true; clearTimeout(timer); listeners.delete(listen); bridge.onCall = null; if (activeTurn === controller) activeTurn = null; };
                listeners.add(listen);
                bridge.onCall = call => { if (cancelled || handingOver) return call.reject(new Error(cancelled ? 'Cancelled' : 'Wait for the last part.')); suspended.set(call.id, call); queued.push(call); if (!timer && controller.sink) timer = setTimeout(flush, COALESCE_MS); };
                activeTurn = controller;
                const wait = new Promise(resolve => { resolveWait = resolve; });
                if (attachAbort(() => { controller.cancel('Aborted'); sink.onError(new Error('Aborted'), true); })) return;

                const deliver = async () => {
                    const turns = turnsOfPrompt(promptBlocks), parts = turns.length, usage = {};
                    for (let i = 0; ; i++) {
                        handingOver = i < parts - 1; toolRefused = false;
                        const res = await ensured.client.prompt({ sessionId: ensured.sessionId, prompt: turns[i] });
                        for (const [k, v] of Object.entries(res?.usage || {})) if (Number.isFinite(v)) usage[k] = (usage[k] || 0) + v;
                        if (!handingOver && toolRefused && turns.length < parts + MAX_REFUSALS) turns.push([{ type: 'text', text: NO_TOOL_REPLY }]);
                        if (i === turns.length - 1 || cancelled || res?.stopReason !== 'end_turn') return res?.usage ? { ...res, usage } : res;
                    }
                };
                void deliver().then(res => { syncedIndex = lastUserIdx; cleanup(); controller.sink?.onDone(res); },
                    err => { cleanup(); const error = err instanceof Error ? err : new Error(String(err)); controller.sink?.onError(error, cancelled || /\baborted\b/iu.test(error.message)); });
                await wait;
            } catch (error) { sink.onError(error instanceof Error ? error : new Error(String(error)), Boolean(options?.signal?.aborted)); }
            finally { if (options?.signal && onAbort) options.signal.removeEventListener('abort', onAbort); }
        })();
        return stream;
    };

    async function shutdown() {
        cancelTurn('Shutdown'); unsub?.(); unsub = null; sessionId = null;
        if (client) { await client.stop().catch(() => {}); client = null; }
        await bridge.stop().catch(() => {});
    }

    /** Signs in inside a staging directory so an aborted or failed attempt never destroys the existing connection. */
    async function login({ signal, prompt, notify } = {}) {
        const binary = findAgy(authCommand || command);
        if (!binary) throw new Error(say('en', 'server.noAgyHere'));
        const staging = `${home}.staging-${randomUUID()}`;
        await fsp.mkdir(staging, { recursive: true, mode: 0o700 });
        try {
            await runAgyAuth('login', staging, { binary, signal, notify, prompt });
            const identity = await runAgyAuth('status', staging, { binary, signal });
            if (!identity) throw new Error(say('en', 'server.googleNotVerified'));
            signal?.throwIfAborted();
            await shutdown();
            const backup = `${home}.backup-${randomUUID()}`, hadOld = fs.existsSync(home);
            if (hadOld) await fsp.rename(home, backup);
            try {
                await fsp.rename(staging, home);
                await fsp.writeFile(marker, identity, { mode: 0o600 });
                if (hadOld) await carryTalks(backup, home);
                if (hadOld) await fsp.rm(backup, { recursive: true, force: true }).catch(() => {});
            } catch (error) {
                if (hadOld && !fs.existsSync(home)) await fsp.rename(backup, home).catch(() => {});
                throw error;
            }
            statusCache = null; modelCache = null;
            return identity;
        } finally { await fsp.rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
    }

    async function logout() {
        await shutdown(); statusCache = null; modelCache = null; models = FALLBACK_MODELS;
        if (!fs.existsSync(home)) return;
        const left = `${home}.left-${randomUUID()}`;
        await fsp.rename(home, left);
        try { await carryTalks(left, home); } finally { await fsp.rm(left, { recursive: true, force: true, maxRetries: 3 }); }
    }

    async function discoverModels({ signal } = {}) {
        if (modelCache && modelCache.expires > Date.now()) return modelCache.models;
        if (!await isLinked({ signal })) return models;
        const cwd = await fsp.mkdtemp(path.join(os.tmpdir(), 'ink-agy-models-')), probe = makeClient(cwd);
        try {
            const timeout = AbortSignal.timeout(20_000), sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
            await probe.start(sig);
            const created = await probe.newSession({ cwd, mcpServers: [] }, sig);
            models = formatModels(created);
            modelCache = { models, expires: Date.now() + MODEL_TTL_MS };
            if (created?.sessionId && probe.alive) await probe.closeSession(created.sessionId);
        } catch { /* Keep fallback models when offline or probe fails. */ }
        finally { await probe.stop().catch(() => {}); await fsp.rm(cwd, { recursive: true, force: true }).catch(() => {}); }
        return models;
    }

    /**
     * One conversation with agy's own image tool, and with no other of its tools; it remembers the pictures of before.
     * It is never deleted: `conversation.id` goes on with an earlier one, `conversation.keep(id)` hears which one it is.
     */
    async function paint({ signal, conversation = {} } = {}, work) {
        const cwd = await fsp.mkdtemp(path.join(os.tmpdir(), 'ink-paint-')), painter = new AcpClient({ cwd, home, command, ownTools: true });
        let session = null, answer = '';
        painter.onPermission = ({ toolCall, options = [] }) => {
            const once = /image/iu.test(String(toolCall?.name || toolCall?.title || '')) && options.find(({ kind }) => kind === 'allow_once');
            return { outcome: once ? { outcome: 'selected', optionId: once.optionId } : { outcome: 'cancelled' } };
        };
        painter.listeners.add(({ update }) => { if (update.sessionUpdate === 'agent_message_chunk') answer += update.content?.text || ''; });
        const folder = () => path.join(home, '.gemini', 'antigravity-cli', 'brain', session);
        try {
            await painter.start(signal);
            const again = conversation.id && await painter.loadSession({ sessionId: conversation.id, cwd, mcpServers: [] }, signal).catch(error => { signal?.throwIfAborted(); console.warn('[agy]', error.message); });
            session = again ? conversation.id : (await painter.newSession({ cwd, mcpServers: [] }, signal)).sessionId;
            if (!again) conversation.keep?.(session);
            const made = new Set();
            let told = Boolean(again);
            return await work(async (prompt, { change, history = [] } = {}) => {
                answer = '';
                const shown = change && !made.has(change) ? [{ type: 'image', data: change.toString('base64'), mimeType: 'image/webp' }] : [];   // a picture of another conversation
                const before = new Set(await fsp.readdir(folder()).catch(() => [])), earlier = !told && handoffContext(history, history.length);   // (when agy has lost the conversation)
                told = true;
                await painter.prompt({ sessionId: session, prompt: [...(earlier ? [{ type: 'text', text: earlier }] : []), { type: 'text', text: `Use your image generation tool once for the picture described here, then stop.\n${prompt}` }, ...shown] }, AbortSignal.any([AbortSignal.timeout(240_000), ...(signal ? [signal] : [])]));
                const file = pictureIn(answer, folder(), before);
                if (!file) throw answer.trim() ? new Error(answer.trim()) : new ModelTrouble('noDrawing', {});
                const image = await fsp.readFile(file);
                made.add(image);
                return { image, text: answer.replace(/!?\[([^\]]*)\]\(\s*<?file:[^)]*\)|<?file:\/\/\/\S+/giu, '$1').trim() };   // where the file lay is nobody's business
            });
        } finally {
            if (session && painter.alive) await painter.closeSession(session);
            await painter.stop();
            await fsp.rm(cwd, { recursive: true, force: true, maxRetries: 3 });
        }
    }

    const auth = { apiKey: { name: PROVIDER_NAME, check: async ({ signal }) => (await isLinked({ signal }) ? { type: 'api_key', source: 'agy' } : undefined), resolve: async ({ signal }) => (await isLinked({ signal }) ? { auth: { apiKey: 'antigravity-acp' }, source: 'agy' } : undefined) } };
    return {
        id: PROVIDER_ID,
        get provider() { return { id: PROVIDER_ID, name: PROVIDER_NAME, baseUrl: 'acp://agy', auth, getModels: () => models, stream: streamSimple, streamSimple }; },
        isLinked, paint, login, logout, discoverModels, shutdown
    };
}
