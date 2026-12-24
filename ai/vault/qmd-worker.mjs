// Isolated optional QMD worker process: exits after inactivity so model RAM is freed.
import fs from 'node:fs/promises';
import path from 'node:path';

const IDLE_MS = Math.max(5_000, Number(process.env.QMD_WORKER_IDLE_MS) || 4 * 60 * 1000);
const FULL_RERANK = process.env.READER_QMD_FULL_RERANK === 'true';
const IGNORE = ['.qmd/**', '.obsidian/**', '_log.md', '.vault-fts.sqlite*', '.hybrid-enabled'];

let store = null, opening = null, timer = null, closing = false, inFlight = 0, queue = Promise.resolve();
const collections = new Map(), active = new Map();

function buildQmdQueries(raw) {
    const line = String(raw || '').replace(/\s+/gu, ' ').trim();
    if (!line) return [];
    const lex = (line.match(/"/gu) || []).length % 2 === 1 ? line.replaceAll('"', '').replace(/\s+/gu, ' ').trim() : line;
    const vec = lex.replace(/(^|\s)-(?:"[^"]*"|[^\s]+)/gu, '$1').replace(/\s+/gu, ' ').trim() || lex.replace(/(^|\s)-+(?=[\w"\p{L}\p{N}])/gu, '$1').replace(/\s+/gu, ' ').trim();
    return [...(lex ? [{ type: 'lex', query: lex }] : []), ...(vec ? [{ type: 'vec', query: vec }] : [])];
}

function scheduleIdleExit() {
    clearTimeout(timer);
    if (!closing && inFlight === 0) (timer = setTimeout(() => void shutdown(0), IDLE_MS)).unref?.();
}

async function getStore(dbPath) {
    if (closing) throw new Error('QMD worker is shutting down.');
    if (store) return store;
    return opening ||= fs.mkdir(path.dirname(dbPath), { recursive: true })
        .then(() => import('@tobilu/qmd'))
        .then(({ createStore }) => createStore({ dbPath }))
        .then(created => (store = created))
        .catch(err => { opening = null; throw err; });
}

async function sync(activeStore, col, root, signal) {
    const resolved = path.resolve(root);
    if (collections.get(col) !== resolved) { await activeStore.addCollection(col, { path: resolved, pattern: '**/*.md', ignore: IGNORE }); collections.set(col, resolved); }
    const update = await activeStore.update({ collections: [col], signal });
    if (update.needsEmbedding) await activeStore.embed({ collection: col, signal });
    if (!(await activeStore.getStatus()).hasVectorIndex) throw Object.assign(new Error('QMD vector index incomplete.'), { statusCode: 503 });
}

async function shutdown(code = 0) {
    if (closing) return;
    closing = true; clearTimeout(timer);
    for (const c of active.values()) c.abort();
    active.clear();
    try { const s = store || (opening ? await opening.catch(() => null) : null); await s?.close(); } catch {}
    process.exit(code);
}

const send = msg => { if (typeof process.send === 'function' && process.connected) { try { process.send(msg); } catch {} } };

process.on('message', msg => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.op === 'close') return void shutdown(0);
    if (msg.op === 'cancel') return active.get(msg.targetId)?.abort();
    const { id, op } = msg, controller = new AbortController();
    active.set(id, controller); inFlight++; clearTimeout(timer);
    const task = queue.then(async () => {
        controller.signal.throwIfAborted();
        if (op === 'removeCollection') {
            if (!store && !opening) return { removed: false };
            collections.delete(msg.collection);
            return { removed: await (await getStore(msg.dbPath)).removeCollection(msg.collection) };
        }
        const activeStore = await getStore(msg.dbPath);
        if (op === 'sync') { await sync(activeStore, msg.collection, msg.root, controller.signal); return { ok: true }; }
        if (op === 'search') {
            if (!msg.skipSync) await sync(activeStore, msg.collection, msg.root, controller.signal);
            const useFull = msg.fullRerank === true || (msg.fullRerank !== false && FULL_RERANK);
            const queries = useFull ? null : buildQmdQueries(msg.query);
            if (!useFull && !queries.length) return { hits: [] };
            const hits = useFull ? await activeStore.search({ collection: msg.collection, query: msg.query, limit: msg.limit, rerank: true, signal: controller.signal })
                : await activeStore.search({ collection: msg.collection, queries, rerank: false, limit: msg.limit, signal: controller.signal });
            const prefix = new RegExp(`^(?:qmd://)?${msg.collection.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}/`, 'u');
            return { hits: (hits || []).map(h => ({ path: String(h.displayPath || h.file || '').replace(/\\/gu, '/').replace(prefix, ''), title: h.title || '', score: Number(h.score) || 0, body: h.bestChunk || h.body || '' })) };
        }
        throw new Error(`Unknown QMD operation: ${op}`);
    });
    queue = task.catch(() => {});
    task.then(result => send({ id, ok: true, result }), err => send({ id, ok: false, aborted: controller.signal.aborted || err?.name === 'AbortError', statusCode: err?.statusCode || null, error: err?.message || String(err) }))
        .finally(() => { active.delete(id); inFlight = Math.max(0, inFlight - 1); scheduleIdleExit(); });
});

for (const ev of ['disconnect', 'SIGTERM', 'SIGINT']) process.on(ev, () => void shutdown(0));
scheduleIdleExit();
