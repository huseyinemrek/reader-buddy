// One conversation with a model through Pi. Whoever needs a model (the chat, the wikis, the map) asks here.
import { say } from '../server/http.mjs';
import { pi } from './pi.mjs';

const { createAgentSession, createExtensionRuntime, SessionManager, SettingsManager } = pi;
const none = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

// Nothing but what is given here: no extensions, skills or context files of this computer.
export const resourcesWith = system => ({
    getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }), getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }), getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }), getSystemPrompt: () => system, getSystemPromptSource: () => undefined, getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [], extendResources() {}, async reload() {}
});

/** Why a model did not answer, as a dictionary key: the reader is told in their own language. `quota` and `signIn` stop longer work. */
export class ModelTrouble extends Error {
    constructor(reason, params) { super(say('en', `server.model.${reason}`, params)); this.reason = reason; this.key = `server.model.${reason}`; this.params = params; }
    /** What a company says, sorted by what the reader can do about it. */
    static of(error, name) {
        if (error instanceof ModelTrouble) return error;
        const reason = String(error?.message || error).slice(0, 300);
        if (/rate.?limit|quota|too many requests|usage.?limit|\b429\b|exhausted/iu.test(reason)) return new ModelTrouble('quota', { name });
        if (/unauthor|\b401\b|credential|sign.?in|log.?in|expired|no api key/iu.test(reason)) return new ModelTrouble('signIn', { name });
        return new ModelTrouble('failed', { name, reason });
    }
}

/**
 * Asks once and gives the whole answer. `system`: who the model is. `tools`: what it may use (Pi's own are off).
 * `file`: where the conversation is kept and goes on from; without it nothing is kept. `history`: what was said before there was
 * a file. `ontext(delta)` hears the answer as it is written, with an empty line between two parts of it.
 */
export async function ask({ accounts, provider, model: wanted, level, system, prompt, tools = [], file, history = [], cwd, signal, ontext = () => {} }) {
    const runtime = await accounts.of(provider), model = runtime.getModel(provider, wanted), name = accounts.providers[provider]?.name || provider;
    if (!model) throw new ModelTrouble('gone', { name });
    signal?.throwIfAborted();
    const manager = file ? SessionManager.open(file, accounts.folder, cwd) : SessionManager.inMemory(cwd);
    for (const { role, text, created } of history) manager.appendMessage({ role, content: [{ type: 'text', text }], timestamp: created, ...(role === 'assistant' && { api: model.api, provider: model.provider, model: model.id, usage: none, stopReason: 'stop' }) });
    const { session } = await createAgentSession({
        cwd, agentDir: accounts.folder, model, thinkingLevel: level, modelRuntime: runtime, resourceLoader: resourcesWith(system), sessionManager: manager, noTools: 'builtin', customTools: tools,
        settingsManager: SettingsManager.inMemory({ compaction: { enabled: true }, retry: { enabled: true, maxRetries: 2 } }, { projectTrusted: false })
    });
    const abort = () => { session.abort().catch(() => { /* It has ended. */ }); };
    let answer = '', going = false;
    session.subscribe(event => {
        const part = event.type === 'message_update' && event.assistantMessageEvent;
        if (event.type === 'message_start') going = false;
        if (!part || part.type !== 'text_delta' || !part.delta || signal?.aborted) return;
        const delta = going || !answer ? part.delta : `\n\n${part.delta}`;
        going = true; answer += delta; ontext(delta);
    });
    signal?.addEventListener('abort', abort, { once: true });
    try {
        await session.prompt(prompt, { expandPromptTemplates: false });
        signal?.throwIfAborted();
        const last = session.messages.findLast(({ role }) => role === 'assistant');
        if (last?.stopReason === 'error') throw new Error(last.errorMessage || '?');
        await runtime.settleCredentialWrites();
        return answer.trim();
    } catch (error) {
        if (signal?.aborted) throw signal.reason;
        throw ModelTrouble.of(error, name);
    } finally { signal?.removeEventListener('abort', abort); session.dispose(); }
}
