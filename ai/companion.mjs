// The chats with a model: asks in a session of Pi, hands it the box, and keeps what was said in the library's database.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Telling } from './telling.mjs';
import { SYSTEM, turnText } from './prompt.mjs';
import { ask, fullnessOf, shorten } from './session.mjs';
import { terminal } from './tool.mjs';
import { undo } from './undo.mjs';

export class Companion {
    turns = new Map();
    /** `characters` plays the people of a book, when the reader talks with one. */
    constructor({ folder, store, texts, characters, accounts }) {
        Object.assign(this, { store, texts, characters, accounts, database: path.join(folder, 'ink.db'), sessions: path.join(folder, 'ai', 'chats') });
        fs.mkdirSync(this.sessions, { recursive: true });
    }
    sessionFile(chat) { return path.join(this.sessions, `${crypto.createHash('sha256').update(chat).digest('hex').slice(0, 32)}.jsonl`); }

    /** Asks in `chat`. The answer comes by itself, whether or not somebody listens. */
    ask(chat, { question, view, book }) {
        const telling = new Telling(), id = crypto.randomUUID(), history = this.store.messages(chat.id);
        this.turns.set(chat.id, telling);
        telling.tell({ chat });
        this.store.addMessage({ id: crypto.randomUUID(), chat: chat.id, role: 'user', text: question });
        let text = '', trouble = null;
        this.answer({ chat, question, view, book, history, id, telling, add: delta => { text += delta; telling.tell({ delta }); } })
            .catch(error => { if (!telling.signal.aborted) { trouble = error; if (!error.key) console.error(error); } })
            .then(async () => {
                text = text.trim().replace(/\[(B\d+:\d+(?:\s*[,;]\s*B\d+:\d+)+)\]/gu, (_, list) => list.split(/\s*[,;]\s*/u).map(place => `[${place}]`).join(''));
                const cited = [...new Set(text.match(/B\d+:\d+(?=\])/gu))], sources = (await Promise.all(cited.map(place => this.texts.source(place)))).filter(Boolean);
                // Half an answer is kept too, and one that changed something has to be there to be undone.
                if (text || this.changed(id)) telling.tell({ message: this.store.addMessage({ id, chat: chat.id, role: 'assistant', text, sources, model: `${chat.options.provider}/${chat.options.model}` }) });
                if (trouble) telling.tell({ error: trouble.key ? { key: trouble.key, params: trouble.params } : { key: 'server.internalError' }, reason: trouble.reason });
            })
            .catch(error => { console.error(error); telling.tell({ error: { key: 'server.model.notKept' } }); })
            .finally(() => { this.turns.delete(chat.id); telling.end(); });
        return telling;
    }
    async answer({ chat, question, view, book: bookId, history, id, telling, add }) {
        const { signal } = telling, { provider, model, level } = chat.options;
        telling.tell({ status: { key: 'server.model.preparing' } });
        const missing = await this.texts.prepare(bookId), books = this.store.books(), book = books.find(entry => entry.id === bookId);
        signal.throwIfAborted();
        const played = chat.options.character && book ? await this.characters.part(book, chat.options.character) : null, folder = played ? await this.characters.heard(book) : this.texts.folder;
        const tool = terminal({ ...this, turn: id, folder, talks: played ? {} : this.accounts.calls?.talks, signal, ontell: event => telling.tell(event) });
        const file = this.sessionFile(chat.id), line = book && await this.texts.lineOf(book, view?.section || 0, view?.text || '');
        const said = turnText({ question, book, file: book && this.texts.name(book), line, view, options: chat.options, books, missing });
        try {
            await ask({
                accounts: this.accounts, provider, model, level, system: played?.system || SYSTEM, tools: [tool], file, onshorten: () => telling.tell({ status: { key: 'server.model.shortening' } }), cwd: this.texts.folder, signal, ontext: add,
                history: fs.existsSync(file) ? [] : history,   // a chat of the old app has no session: it begins with what was said
                prompt: played ? question : said
            });
        } finally { if (played) await fs.promises.rm(folder, { recursive: true, force: true }); }
    }
    /** The sessions of the chats, for the list of calls. */
    talks() { return new Map(this.store.chats().map(({ id, title, book, options }) => { const { provider, model } = JSON.parse(options); return [this.sessionFile(id), { chat: id, label: title, bookId: book, provider, model }]; })); }
    /** How full a chat is for the model it is held with, or for another one. */
    fullness(chat, { provider, model } = chat.options) { return fullnessOf({ accounts: this.accounts, provider, model, file: this.sessionFile(chat.id), cwd: this.texts.folder }); }
    /** Sums up the first part of a chat. Meanwhile nothing can be asked in it, and it can be stopped like an answer. */
    async shorten(chat) {
        const telling = new Telling(), { provider, model, level } = chat.options;
        this.turns.set(chat.id, telling);
        telling.tell({ status: { key: 'server.model.shortening' } });
        try { await shorten({ accounts: this.accounts, provider, model, level, system: SYSTEM, file: this.sessionFile(chat.id), cwd: this.texts.folder, signal: telling.signal }); }
        finally { this.turns.delete(chat.id); telling.end(); }
    }
    changed(turn) { return Boolean(this.store.db.prepare('SELECT 1 FROM undo WHERE turn = ?').get(turn)); }
    undo(turn) { return undo(this.store.db, turn); }
    async forget(chat) {
        const turn = this.turns.get(chat);
        turn?.stop();
        for await (const _ of turn || []) { /* until it has ended */ }
        fs.rmSync(this.sessionFile(chat), { force: true });
    }
}
