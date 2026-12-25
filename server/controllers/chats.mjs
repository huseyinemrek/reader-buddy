// Chats, undo, and model accounts that answer in them.
import crypto from 'node:crypto';
import { Refusal, body, written } from '../http.mjs';

const SCOPES = ['auto', 'book', 'series', 'chosen', 'library'];

export function createChatsController() {
    const find = (store, id) => { const chat = store.chat(id); if (!chat) throw new Refusal(404, 'server.noChat'); return chat; };
    const provider = (accounts, id) => { if (!Object.hasOwn(accounts.providers, id)) throw new Refusal(404, 'server.unknownProvider'); return id; };
    const show = (store, companion, chat) => ({
        ...chat,
        messages: store.messages(chat.id).map(message => ({ ...message, changed: message.role === 'assistant' && companion.changed(message.id) })),
        running: companion.turns.has(chat.id)
    });

    return {
        listAccounts: async req => {
            const { store, companion } = req.library;
            return { json: { accounts: await companion.accounts.list(), chosen: store.setting('chat', {}) } };
        },
        login: req => {
            const { accounts } = req.library.companion;
            return { telling: accounts.login(provider(accounts, req.params.id)) };
        },
        answerLogin: async req => {
            const { accounts } = req.library.companion;
            const login = accounts.logins.get(provider(accounts, req.params.id));
            if (!login?.answer) throw new Refusal(409, 'server.noPendingLogin');
            login.answer(written((await body(req)).answer, 4000, 'server.codeField'));
            return { json: {} };
        },
        cancelLogin: req => {
            const { accounts } = req.library.companion;
            accounts.logins.get(provider(accounts, req.params.id))?.stop();
            return { json: {} };
        },
        useAccount: async req => {
            const { accounts } = req.library.companion;
            const { id } = req.params;
            const { number } = await body(req);
            if (!(await accounts.linked(provider(accounts, id))).includes(number)) throw new Refusal(404, 'server.model.noAccount');
            accounts.use(id, number);
            return { json: {} };
        },
        logout: async req => {
            const { accounts } = req.library.companion;
            await accounts.logout(provider(accounts, req.params.id), Number(req.query.number) || undefined);
            return { json: {} };
        },
        listChats: req => ({ json: req.library.store.chats().map(({ options, ...chat }) => chat) }),
        getChat: req => ({ json: show(req.library.store, req.library.companion, find(req.library.store, req.params.id)) }),
        deleteChat: async req => {
            const { store, companion } = req.library;
            find(store, req.params.id);
            await companion.forget(req.params.id);
            store.removeChat(req.params.id);
            return { json: {} };
        },
        createChat: async req => {
            const { store, companion } = req.library;
            const { accounts } = companion;
            const wanted = await body(req), question = written(wanted.question, 20000, 'calls.question');
            const known = wanted.chat ? find(store, wanted.chat) : null;
            const { scope = 'auto', books = [], spoilers = false, level, character } = wanted.options || {};
            if (!question) throw new Refusal(400, 'server.badQuestionText');
            if (!SCOPES.includes(scope) || !Array.isArray(books) || books.length > 500) throw new Refusal(400, 'server.badScope');
            if (known && companion.turns.has(known.id)) throw new Refusal(409, 'server.chatBusy');
            const account = (await accounts.list()).find(entry => entry.id === wanted.options?.provider);
            const model = account?.models.find(entry => entry.id === wanted.options.model);
            if (!account?.linked || !model) throw new Refusal(409, 'server.badAccountModel');
            const options = {
                provider: account.id, model: model.id, level: model.levels.includes(level) ? level : model.levels[0],
                scope, books: books.map(String), spoilers: Boolean(spoilers),
                ...(character && { character: String(character).slice(0, 300) })
            };
            const book = wanted.book && store.book(wanted.book) ? wanted.book : null;
            store.keepSetting('chat', options);
            const chat = store.keepChat({ id: known?.id || crypto.randomUUID(), title: known?.title || question.replace(/\s+/gu, ' ').slice(0, 80), book: known ? known.book : book, options });
            return { status: 201, telling: companion.ask(chat, { question, view: wanted.view, book }) };
        },
        followTurn: req => {
            find(req.library.store, req.params.id);
            return { telling: req.library.companion.turns.get(req.params.id) || [] };
        },
        fullness: async req => {
            const { store, companion } = req.library, { provider: id, model } = req.query, chat = find(store, req.params.id);
            return { json: { fullness: await companion.fullness(chat, id && model ? { provider: provider(companion.accounts, id), model } : chat.options) } };
        },
        shorten: async req => {
            const { store, companion } = req.library, chat = find(store, req.params.id);
            if (companion.turns.has(chat.id)) throw new Refusal(409, 'server.chatBusy');
            try { await companion.shorten(chat); }
            catch (error) { if (error.key) throw new Refusal(error.reason === 'shortEnough' ? 409 : 502, error.key, error.params); if (!/Durduruldu/u.test(error.message)) throw error; }
            return { json: { fullness: await companion.fullness(chat) } };
        },
        stopTurn: req => {
            req.library.companion.turns.get(req.params.id)?.stop();
            return { json: {} };
        },
        undo: req => ({ json: { changes: req.library.companion.undo(req.params.turn) } })
    };
}
