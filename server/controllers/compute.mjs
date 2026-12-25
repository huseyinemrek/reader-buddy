// What the home computer asks for (worker/home.mjs): a book to read, its PDF, and a place to bring the finished one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Refusal, body } from '../http.mjs';

const digest = text => crypto.createHash('sha256').update(String(text)).digest();

export function createComputeController({ ocr, secret, mostBytes }) {
    const lease = req => [Number(req.params.number), String(req.headers['x-lease'] || '')];
    const kept = held => { if (!held) throw new Refusal(410, 'server.leaseLost'); return held; };
    return {
        guard(req, res, next) {
            const said = /^Bearer (.+)$/u.exec(req.headers.authorization || '')?.[1] || '';
            if (!secret) next(new Refusal(404, 'server.noWorker'));
            else next(crypto.timingSafeEqual(digest(said), digest(secret)) ? undefined : new Refusal(401, 'server.authRequired'));
        },
        claim: () => ({ noStore: true, json: { job: ocr.claim() } }),
        input: req => ({ noStore: true, file: kept(ocr.input(...lease(req))) }),
        progress: async req => { const { stage, done, total } = await body(req), whole = value => Number.isInteger(value) ? value : null; kept(ocr.progress(...lease(req), { stage: stage ? String(stage).slice(0, 20) : null, done: whole(done), total: whole(total) })); return { json: {} }; },
        output: async req => {
            kept(await ocr.receive(...lease(req), async file => {
                let size = 0;
                await pipeline(req, new Transform({ transform(part, _, done) { size += part.length; done(size > mostBytes ? new Refusal(413, 'server.requestTooBig') : null, part); } }), fs.createWriteStream(file));
                const handle = await fs.promises.open(file), { buffer } = await handle.read(Buffer.alloc(5), 0, 5, 0);
                await handle.close();
                if (buffer.toString('latin1') !== '%PDF-') throw new Refusal(400, 'server.badFormat');
            }));
            return { json: {} };
        },
        give: async req => { const { error, again } = await body(req); kept(ocr.give(...lease(req), { error: String(error || '?').slice(0, 500), again: again === true })); return { json: {} }; }
    };
}
