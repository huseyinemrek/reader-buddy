// Background model calls: list, live NDJSON follow, and follow-up question.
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
            return { status: 202, json: await req.library.calls.ask(req.params.id, text) };
        }
    };
}
