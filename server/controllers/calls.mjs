// Background model calls: list, live NDJSON follow, and follow-up question.
import { setTimeout as pause } from 'node:timers/promises';
import { Refusal, body, written } from '../http.mjs';

export function createCallsController() {
    return {
        list: async req => ({ json: { calls: await req.library.calls.list() } }),
        follow: async req => {
            const { id } = req.params;
            if (!await req.library.calls.open(id)) throw new Refusal(404, 'server.noCall');
            return { telling: req.library.calls.follow(id, req.gone) };
        },
        ask: async req => {
            const text = written((await body(req)).text, 8000, 'calls.question');
            if (!text) throw new Refusal(400, 'server.badQuestionText');
            const { calls, work, characters, companion, store } = req.library, call = await calls.open(req.params.id);
            // What is said about a picture changes the picture.
            if (['picture', 'portrait'].includes(call?.kind)) {
                if (call.status === 'running') throw new Refusal(409, 'server.askBusy');
                const character = call.kind === 'portrait' ? await characters.open(req.library.find(call.bookId), call.subject) : null;
                if (call.kind === 'portrait' && !character) throw new Refusal(404, 'server.noCharacter');
                return { status: 202, json: await work.redraw(call, text, character ? { character, looks: characters.looks(character) } : {}).catch(error => { throw error.key && !error.status ? new Refusal(502, error.key, error.params) : error; }) };
            }
            // A chat goes on as the chat it is.
            if (call?.kind === 'chat') {
                const chat = store.chat(call.chat);
                if (companion.turns.has(chat.id)) throw new Refusal(409, 'server.askBusy');
                companion.ask(chat, { question: text, view: {}, book: chat.book });
                while (companion.turns.has(chat.id) && !calls.running.has(call.id)) await pause(20);
                return { status: 202, json: { id: call.id } };
            }
            return { status: 202, json: await calls.ask(req.params.id, text) };
        }
    };
}
