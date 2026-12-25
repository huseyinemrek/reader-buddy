// Background model calls kept as Pi session files: live observation, and follow-up questions. They stay until the reader deletes the book or the chat.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { ModelTrouble, resourcesWith } from './session.mjs';
import { runCommand } from './sandbox.mjs';
import { guide } from './prompt.mjs';
import { Refusal } from '../server/http.mjs';

const { createAgentSession, SessionManager, SettingsManager } = await import('@earendil-works/pi-coding-agent');
const { Type } = await import('typebox');

export const MARK = 'reader-call';
const EDGE_BYTES = 8192;
const TELL_EVERY = 150;
const SHOWN = ['user', 'assistant', 'toolResult'];
const READER_ASKS = 'The last message comes from the reader, who has read this conversation and speaks to you directly. Answer them in plain sentences in their own language, not in JSON and not in the form the task before asked for.';

const linesOf = text => text.split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
const idOf = file => path.basename(file, '.jsonl').split('_').at(-1);
const shown = ({ turns, since, ...facts }) => (facts.status === 'running' ? { ...facts, ms: Date.now() - since } : facts);

function turnOf({ role, content, timestamp, toolName, isError, stopReason, errorMessage }) {
    const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content || [];
    const join = (type, field) => parts.filter(part => part?.type === type).map(part => part[field]).join('\n\n');
    const tools = parts.filter(part => part?.type === 'toolCall').map(({ name, arguments: input }) => ({ name, input }));
    return {
        role: role === 'toolResult' ? 'tool' : role, at: timestamp, text: join('text', 'text'), thinking: join('thinking', 'thinking'),
        ...(tools.length && { tools }), ...(toolName && { tool: toolName }),
        ...((isError || stopReason === 'error') && { failed: errorMessage || true })
    };
}
const turnsOf = entries => entries.flatMap(({ type, message, summary, timestamp }) => (type === 'compaction' ? [{ role: 'summary', at: Date.parse(timestamp), text: summary, thinking: '' }] : type === 'message' && SHOWN.includes(message?.role) ? [turnOf(message)] : []));

function factsOf(entries) {
    const head = entries.find(({ type }) => type === 'session');
    if (!head?.id) return null;
    const marks = entries.filter(({ customType }) => customType === MARK), last = marks.at(-1);
    return {
        id: head.id, at: Date.parse(last?.timestamp || head.timestamp) || Date.now(),
        label: entries.find(({ type }) => type === 'session_info')?.name || '',
        marked: marks.length > 0, ...marks[0]?.data, conversation: marks.findLast(({ data }) => data?.conversation)?.data.conversation, status: 'cut', ...(last?.data?.status && last.data)
    };
}

export class Calls {
    /** The folders of the sessions as a model sees them in its terminal: name -> folder. */
    talks = {};
    /** The chats keep their sessions themselves: file -> { chat, label, bookId, provider, model }. */
    chats = () => new Map();
    running = new Map(); known = new Map();
    constructor({ folder, accounts = null, store = null, texts = null, database = null } = {}) {
        Object.assign(this, { folder, accounts, store, texts, database });
        fs.mkdirSync(folder, { recursive: true });
    }
    async files() { return [...await this.ownFiles(), ...[...this.chats().keys()].filter(file => fs.existsSync(file))]; }
    /** What the list says of a file. A chat has the name it has now, and one from before there was this list has no mark. */
    told(file, facts) {
        const chat = this.chats().get(file);
        return facts && { ...chat, ...facts, id: idOf(file), ...(chat && { kind: 'chat', label: chat.label, bookId: chat.bookId, chat: chat.chat, ...(!facts.marked && { status: 'done' }) }) };
    }
    async ownFiles() { return (await fsp.readdir(this.folder).catch(() => [])).filter(name => name.endsWith('.jsonl')).map(name => path.join(this.folder, name)); }
    async fileOf(id) { return (await this.files()).find(file => idOf(file) === id) || null; }
    async removeFile(file) { for (const name of [path.basename(file), ...this.pictures(idOf(file))]) await fsp.rm(path.join(this.folder, name), { force: true }); this.known.delete(file); }

    /** Every picture that was ever made stays beside its session, also when another one has taken its place in the book. */
    pictures = id => fs.readdirSync(this.folder).filter(name => name.startsWith(`${id}-`));
    async keepPicture(id, image) {
        const type = image.subarray(8, 12).toString() === 'WEBP' ? 'webp' : image[0] === 0x89 ? 'png' : 'jpg';
        await fsp.writeFile(path.join(this.folder, `${id}-${this.pictures(id).length + 1}.${type}`), image);
    }

    async glance(file) {
        if (this.known.has(file)) return this.known.get(file);
        const handle = await fsp.open(file);
        try {
            const { size } = await handle.stat();
            const readAt = async (at, length = EDGE_BYTES) => {
                const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, at);
                return buffer.toString('utf8', 0, bytesRead);
            };
            const head = await readAt(0), tail = size > EDGE_BYTES ? await readAt(size - EDGE_BYTES) : '';
            const facts = factsOf([...linesOf(head.includes('\n') ? head.slice(0, head.lastIndexOf('\n')) : head), ...linesOf(tail.slice(tail.indexOf('\n') + 1))])
                || factsOf(linesOf(await fsp.readFile(file, 'utf8')));
            if (facts) this.known.set(file, facts);
            return facts;
        } finally { await handle.close(); }
    }

    async modelNames() {
        const names = new Map();
        for (const account of await this.accounts?.list().catch(() => []) || []) {
            for (const model of account.models || []) names.set(`${account.id}/${model.id}`, model.name || model.id);
        }
        return names;
    }

    async begin({ label, session, file: own = null, recall = null, ...about } = {}) {
        const name = typeof label === 'string' ? label.replace(/^\[|\]$/gu, '').trim() : '';
        if (!name && !about.kind && !session && !own) {
            const manager = SessionManager.inMemory(this.folder);
            recall?.(manager);
            return { id: null, manager, observe() {}, end() {} };
        }
        const file = session ? await this.fileOf(session) : own;
        if (session && !file) throw new Refusal(404, 'server.noCall');
        const manager = file ? SessionManager.open(file, this.folder, this.folder) : SessionManager.create(this.folder, this.folder);
        if (!file && name) manager.appendSessionInfo(name);
        manager.appendCustomEntry(MARK, session ? { again: true } : { ...about, ...(recall && { rebuilt: true }) });
        if (!file) recall?.(manager);
        const by = { provider: about.provider, model: about.model }, started = Date.now(), usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
        const entries = [manager.getHeader(), ...manager.getEntries()];
        const call = { ...this.told(manager.getSessionFile(), factsOf(entries)), ...by, status: 'running', since: started, usage, turns: turnsOf(entries) };
        this.running.set(call.id, call);
        const calls = this;
        return {
            id: call.id, manager, call,
            observe({ type, message }) {
                if (!SHOWN.includes(message?.role)) return;
                if (type === 'message_start') call.turns.push(turnOf(message));
                else if (type === 'message_update' || type === 'message_end') call.turns[call.turns.length - 1] = turnOf(message);
                if (type === 'message_end' && message.role === 'assistant') for (const key of Object.keys(usage)) usage[key] += Number(message.usage?.[key]) || 0;
            },
            end({ error = null, stopped = false } = {}) {
                const done = { ...by, status: stopped ? 'stopped' : error ? 'failed' : 'done', ms: Date.now() - started, usage, ...(error && !stopped ? { error: String(error.message || error).slice(0, 300) } : {}) };
                try { manager.appendCustomEntry(MARK, done); } catch (problem) { console.warn('[calls]', problem.message); }
                Object.assign(call, done, { at: Date.now() });
                calls.known.delete(manager.getSessionFile());
                calls.running.delete(call.id);
            }
        };
    }

    async record({ signal, ...about }, work) {
        const call = await this.begin({ ...about, tools: false });
        const sayTurn = (role, text, rest = {}) => {
            const message = { role, content: [{ type: 'text', text }], timestamp: Date.now(), ...rest };
            call.manager.appendMessage(message);
            for (const type of ['message_start', 'message_end']) call.observe({ type, message });
        };
        let failure = null;
        try {
            return await work(async (prompt, ask) => {
                const history = call.manager.buildSessionContext().messages;
                sayTurn('user', prompt);
                const answer = await ask(history);
                const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, ...answer.usage };
                if (answer.image) await this.keepPicture(call.id, answer.image);
                sayTurn('assistant', answer.text, { api: about.provider, provider: about.provider, model: about.model, usage, stopReason: 'stop' });
                return answer;
            }, { id: call.call.conversation, keep: conversation => call.manager.appendCustomEntry(MARK, { conversation }) });
        } catch (error) { failure = error; throw error; }
        finally { call.end({ error: failure, stopped: Boolean(failure && signal?.aborted) }); }
    }

    async list() {
        const names = await this.modelNames();
        const found = new Map();
        for (const file of await this.files()) {
            const live = this.running.get(idOf(file)), facts = live ? shown(live) : this.told(file, await this.glance(file).catch(() => null));
            if (facts) found.set(facts.id, facts);
        }
        for (const live of this.running.values()) found.set(live.id, shown(live));   // (one that has just begun has no file yet)
        return [...found.values()].sort((a, b) => (b.status === 'running') - (a.status === 'running') || b.at - a.at || (a.id < b.id ? 1 : -1)).map(item => ({ ...item, modelName: names.get(`${item.provider}/${item.model}`) || item.model }));
    }

    async open(id) {
        const names = await this.modelNames();
        const addName = item => item && { ...item, modelName: names.get(`${item.provider}/${item.model}`) || item.model };
        if (this.running.has(id)) return addName(this.running.get(id));
        const file = await this.fileOf(id);
        if (!file) return null;
        const entries = linesOf(await fsp.readFile(file, 'utf8')), facts = this.told(file, factsOf(entries));
        return facts ? addName({ ...facts, turns: turnsOf(entries) }) : null;
    }

    async *follow(id, signal) {
        const call = this.running.get(id) || await this.open(id);
        if (!call) return;
        const told = [];
        yield { call: shown(call) };
        while (!signal?.aborted) {
            const over = call.status !== 'running';
            for (let i = Math.max(0, told.length - 1); i < call.turns.length; i++) {
                const turn = call.turns[i], before = told[i];
                if (turn === before) continue;
                const grows = before && turn.text.startsWith(before.text) && turn.thinking.startsWith(before.thinking)
                    && isDeepStrictEqual({ ...turn, text: '', thinking: '' }, { ...before, text: '', thinking: '' });
                yield grows ? { turn: i, add: { text: turn.text.slice(before.text.length), thinking: turn.thinking.slice(before.thinking.length) } } : { turn: i, is: turn };
                told[i] = turn;
            }
            if (over) { yield { call: shown(call) }; return; }
            try { await pause(TELL_EVERY, null, { signal }); } catch { return; }
        }
    }

    /** Continues a finished call in the background with a reader follow-up question. */
    async ask(id, text, { signal } = {}) {
        const question = String(text || '').trim();
        if (!question || question.length > 8000) throw new Refusal(400, 'server.badQuestionText');
        const existing = await this.open(id);
        if (!existing) throw new Refusal(404, 'server.noCall');
        if (existing.status === 'running') throw new Refusal(409, 'server.askBusy');
        if (!this.accounts) throw new Refusal(409, 'server.linkFirst');
        const account = (await this.accounts.list()).find(entry => entry.id === existing.provider);
        if (!account?.linked) throw new Refusal(409, 'server.linkFirst');
        const runtime = await this.accounts.of(existing.provider);
        const model = runtime.getModel(existing.provider, existing.model) || runtime.getModels(existing.provider)[0];
        if (!model) throw new Refusal(409, 'server.model.gone', { name: account.name });

        const call = await this.begin({ session: id, provider: existing.provider, model: model.id, tools: existing.tools });
        const tools = existing.tools && this.texts && this.database ? [{
            name: 'bash', label: 'bash', description: 'Runs a bash command in /library with books/, sessions/ and guide.md.',
            parameters: Type.Object({ command: Type.String() }),
            execute: async (_, { command }, stopped) => {
                const files = { 'guide.md': guide({ db: this.store.db, books: this.store.books(), names: this.store.books().map(entry => this.texts.name(entry)) }) };
                const { text: out } = await runCommand({ command, folder: this.texts.folder, talks: this.talks, database: this.database, turn: call.id, files, signal: AbortSignal.any([signal, stopped].filter(Boolean)) });
                return { content: [{ type: 'text', text: out }], details: {} };
            }
        }] : [];

        void (async () => {
            let session, failure = null;
            try {
                if (tools.length) await this.texts.prepare(existing.bookId);
                ({ session } = await createAgentSession({
                    cwd: this.texts?.folder || this.folder, agentDir: this.accounts.folder, model, modelRuntime: runtime,
                    resourceLoader: resourcesWith(READER_ASKS), sessionManager: call.manager,
                    noTools: tools.length ? 'builtin' : 'all', ...(tools.length ? { customTools: tools } : { tools: [] }),
                    settingsManager: SettingsManager.inMemory({ compaction: { enabled: true }, retry: { enabled: true, maxRetries: 1 } }, { projectTrusted: false })
                }));
                const unsub = session.subscribe(event => call.observe(event)), abort = () => { void session.abort().catch(() => {}); };
                signal?.addEventListener('abort', abort, { once: true });
                try {
                    await session.prompt(question, { expandPromptTemplates: false });
                    signal?.throwIfAborted();
                    const last = session.messages.findLast(({ role }) => role === 'assistant');
                    if (last?.stopReason === 'error') throw new Error(last.errorMessage || '?');
                } finally { unsub(); signal?.removeEventListener('abort', abort); }
            } catch (error) { failure = signal?.aborted ? error : ModelTrouble.of(error, account.name); }
            finally { session?.dispose(); call.end({ error: failure, stopped: Boolean(failure && signal?.aborted) }); }
        })();
        return { id: call.id };
    }

    /** Takes away the calls of a book; a chat about it stays. */
    async forgetBook(bookId) {
        for (const file of await this.ownFiles()) if ((await this.glance(file).catch(() => null))?.bookId === bookId) await this.removeFile(file);
    }
}
