// SQLite vault word search (FTS5 with plain-SQLite fallback) and optional QMD hybrid search over virtual vault entries.
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Refusal } from '../../server/http.mjs';
import { fold } from '../../reader-core/fold.js';
import { buildVault, exportVaultZip, parseFrontmatter, readVaultGraph, vaultSummary } from './obsidian.mjs';
import { canResolveQmd } from './qmd-resolve.mjs';

const WORKER = path.join(import.meta.dirname, 'qmd-worker.mjs');

export function ftsTokens(query) {
    const tokens = fold(query).split(/[^\p{L}\p{N}\p{M}]+/u).map(t => t.trim()).filter(t => t.length >= 2).slice(0, 12);
    return [...new Set(tokens)];
}

function makeSnippet(body, query, maxLen = 240) {
    const clean = String(body || '').replace(/\r?\n+/gu, ' ').replace(/\s+/gu, ' ').trim();
    if (!clean) return '';
    const tokens = ftsTokens(query), folded = fold(clean);
    let best = -1;
    for (const tok of tokens) { const idx = folded.indexOf(tok); if (idx >= 0 && (best < 0 || idx < best)) best = idx; }
    if (best < 0) return clean.slice(0, maxLen);
    const start = Math.max(0, best - 60), slice = clean.slice(start, start + maxLen);
    return `${start > 0 ? '…' : ''}${slice}${start + maxLen < clean.length ? '…' : ''}`;
}

export function createVault({ store, folder = null, loadQmd = null, forcePlain = false, idleMs = null } = {}) {
    let memDb = null, ftsReady = false, lastSig = null, lastGraph = null, lastBuilt = null;
    let qmdCheck = null, worker = null, reqSeq = 0, qmdLoaded = null, qmdStore = null, qmdQueue = Promise.resolve();
    const pending = new Map();

    const hybridEnabled = () => Boolean(store?.setting('vault_hybrid', false));
    const isQmdAvailable = async () => loadQmd ? Boolean((await (qmdLoaded ||= Promise.resolve().then(loadQmd).catch(() => null)))?.createStore) : (qmdCheck ??= canResolveQmd());

    function ensureDb() {
        if (memDb) return memDb;
        memDb = new DatabaseSync(':memory:');
        memDb.exec('CREATE TABLE vault_docs (rel_path TEXT PRIMARY KEY, title TEXT NOT NULL, tags TEXT NOT NULL, body TEXT NOT NULL, folded_title TEXT NOT NULL, folded_tags TEXT NOT NULL, folded_body TEXT NOT NULL)');
        if (!forcePlain) {
            try { memDb.exec("CREATE VIRTUAL TABLE vault_fts USING fts5(rel_path UNINDEXED, title, tags, body, tokenize='unicode61 remove_diacritics 2')"); ftsReady = true; }
            catch { ftsReady = false; }
        }
        return memDb;
    }

    function syncIndex({ graph = null, language = 'tr' } = {}) {
        const built = buildVault({ store, graph, language });
        const sig = createHash('sha256').update(JSON.stringify([...built.files.entries()].sort((a, b) => a[0].localeCompare(b[0])))).digest('hex');
        if (sig === lastSig && memDb) return { built, graphObj: lastGraph, sig };
        const db = ensureDb();
        db.exec('DELETE FROM vault_docs');
        if (ftsReady) db.exec('DELETE FROM vault_fts');
        const insDoc = db.prepare('INSERT INTO vault_docs VALUES (?,?,?,?,?,?,?)');
        const insFts = ftsReady ? db.prepare('INSERT INTO vault_fts VALUES (?,?,?,?)') : null;
        for (const [rel, raw] of built.files) {
            if (!rel.endsWith('.md')) continue;
            const { data, body } = parseFrontmatter(raw);
            const title = String(data.title || /^#\s+(.+)$/mu.exec(body)?.[1]?.trim() || rel);
            const tags = [data.type, data.group, data.category, data.kind, ...(Array.isArray(data.tags) ? data.tags : [])].filter(Boolean).join(' ');
            const ft = `${title} ${fold(title)}`, fg = `${tags} ${fold(tags)}`, fb = `${body} ${fold(body)}`;
            insDoc.run(rel, title, tags, body, ft, fg, fb);
            insFts?.run(rel, ft, fg, fb);
        }
        lastSig = sig; lastBuilt = built; lastGraph = readVaultGraph(built.files);
        return { built, graphObj: lastGraph, sig };
    }

    function querySqlite(query, limit, { graph = null, language = 'tr' } = {}) {
        const { graphObj } = syncIndex({ graph, language });
        const tokens = ftsTokens(query);
        if (!tokens.length) return { engine: ftsReady ? 'fts5' : 'sqlite', hits: [], graphObj };
        const db = ensureDb(), cap = Math.max(1, Math.min(30, limit + 4));
        if (ftsReady) {
            const match = tokens.map(t => `"${t}"*`).join(' OR ');
            const rows = db.prepare('SELECT f.rel_path, d.title, d.body, bm25(vault_fts, 0.0, 4.0, 2.0, 1.0) AS rank FROM vault_fts f JOIN vault_docs d ON d.rel_path = f.rel_path WHERE vault_fts MATCH ? ORDER BY rank ASC LIMIT ?').all(match, cap);
            return { engine: 'fts5', graphObj, hits: rows.map(r => ({ path: r.rel_path, title: r.title, score: Number.isFinite(r.rank) ? Math.abs(r.rank) : 0.5, snippet: makeSnippet(r.body, query), source: 'fts5' })) };
        }
        // Plain SQLite fallback when FTS5 is not compiled in: filter with SQLite INSTR, score by field weights.
        const where = tokens.map(() => "(instr(folded_title, ?) > 0 OR instr(folded_tags, ?) > 0 OR instr(folded_body, ?) > 0)").join(' OR ');
        const params = tokens.flatMap(tok => [tok, tok, tok]);
        const rows = db.prepare(`SELECT rel_path, title, body, folded_title, folded_tags, folded_body FROM vault_docs WHERE ${where}`).all(...params);
        const scored = rows.map(r => {
            let score = 0;
            for (const tok of tokens) {
                if (r.folded_title.includes(tok)) score += 4;
                if (r.folded_tags.includes(tok)) score += 2;
                if (r.folded_body.includes(tok)) score += 1;
            }
            return { path: r.rel_path, title: r.title, score, snippet: makeSnippet(r.body, query), source: 'sqlite' };
        }).sort((a, b) => b.score - a.score).slice(0, cap);
        return { engine: 'sqlite', graphObj, hits: scored };
    }

    async function runQmd(op, payload, signal, files) {
        signal?.throwIfAborted();
        const col = `v_${createHash('sha256').update(String(folder || store?.books()?.[0]?.id || 'vault')).digest('hex').slice(0, 16)}`;
        if (loadQmd) {
            const task = qmdQueue.then(async () => {
                signal?.throwIfAborted();
                const mod = await (qmdLoaded ||= Promise.resolve().then(loadQmd));
                qmdStore ||= await mod.createStore({ dbPath: ':memory:' });
                if (op === 'removeCollection') return { removed: await qmdStore.removeCollection?.(col) ?? false };
                const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ink-qmd-'));
                try {
                    for (const [rel, text] of files) { const full = path.join(tmp, rel); await fsp.mkdir(path.dirname(full), { recursive: true }); await fsp.writeFile(full, text); }
                    await qmdStore.addCollection?.(col, { path: tmp, pattern: '**/*.md', ignore: [] });
                    const upd = await qmdStore.update?.({ collections: [col], signal });
                    if (upd?.needsEmbedding) await qmdStore.embed?.({ collection: col, signal });
                    const hits = await qmdStore.search({ collection: col, query: payload.query, queries: [{ type: 'lex', query: payload.query }, { type: 'vec', query: payload.query }], limit: payload.limit, signal });
                    return { hits: (hits || []).map(h => ({ path: String(h.displayPath || h.file || '').replace(new RegExp(`^(?:qmd://)?${col}/`, 'u'), ''), title: h.title || '', score: Number(h.score) || 0, body: h.bestChunk || h.body || '' })) };
                } finally { await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
            });
            qmdQueue = task.catch(() => {});
            return task;
        }
        if (!worker || !worker.connected || worker.exitCode !== null) {
            const env = { ...process.env, ...(idleMs != null ? { QMD_WORKER_IDLE_MS: String(idleMs) } : {}) };
            const child = fork(WORKER, [], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [], windowsHide: true, env });
            child.on('message', msg => { const p = pending.get(msg?.id); if (!p) return; pending.delete(msg.id); if (msg.ok) p.resolve(msg.result); else p.reject(msg.statusCode ? new Refusal(msg.statusCode, 'server.hybridFailed') : new Error(msg.error)); });
            const failAll = err => { if (worker === child) worker = null; for (const [id, p] of pending) { pending.delete(id); p.reject(err); } };
            child.once('error', failAll); child.once('exit', () => failAll(new Error('QMD closed')));
            worker = child;
        }
        const tmp = op === 'search' ? await fsp.mkdtemp(path.join(os.tmpdir(), 'ink-qmd-')) : null;
        if (tmp) for (const [rel, text] of files) { const full = path.join(tmp, rel); await fsp.mkdir(path.dirname(full), { recursive: true }); await fsp.writeFile(full, text); }
        const id = ++reqSeq, dbPath = path.join(folder || os.tmpdir(), '.qmd-shared', 'index.sqlite');
        return new Promise((resolve, reject) => {
            const cleanTmp = () => tmp && void fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
            const onAbort = () => { if (pending.delete(id)) { cleanTmp(); try { worker?.send({ op: 'cancel', targetId: id }); } catch {} reject(signal.reason || new Refusal(499, 'server.cancelled')); } };
            signal?.addEventListener('abort', onAbort, { once: true });
            pending.set(id, { resolve: v => { signal?.removeEventListener('abort', onAbort); cleanTmp(); resolve(v); }, reject: e => { signal?.removeEventListener('abort', onAbort); cleanTmp(); reject(e); } });
            worker.send({ id, op, dbPath, collection: col, root: tmp, ...payload }, err => { if (err && pending.delete(id)) { signal?.removeEventListener('abort', onAbort); cleanTmp(); reject(err); } });
        });
    }

    async function setHybrid(enabled) {
        if (typeof enabled !== 'boolean') throw new Refusal(400, 'server.badSearchSetting');
        if (enabled && !await isQmdAvailable()) throw new Refusal(503, 'server.noQmd');
        store.keepSetting('vault_hybrid', enabled);
        if (!enabled) await runQmd('removeCollection', {}, null, new Map()).catch(() => {});
        return status();
    }

    async function search(query, { limit = 8, includeNeighbors = true, signal, graph = null, language = 'tr' } = {}) {
        signal?.throwIfAborted();
        const q = String(query || '').trim();
        if (!q) return { engine: 'none', query: q, results: [] };
        const capped = Math.max(1, Math.min(25, Number(limit) || 8));
        const hybrid = hybridEnabled();
        let engine, rawHits, graphObj, built;
        if (hybrid) {
            ({ built, graphObj } = syncIndex({ graph, language }));
            if (!built.files.size) return { engine: 'qmd-hybrid', query: q, results: [] };
            const res = await runQmd('search', { query: q, limit: capped + 4 }, signal, built.files).catch(err => {
                if (err instanceof Refusal) throw err;
                throw new Refusal(503, 'server.hybridFailed');
            });
            engine = 'qmd-hybrid';
            rawHits = (res?.hits || []).map(h => ({ ...h, snippet: makeSnippet(h.body, q), source: 'qmd-hybrid' }));
        } else {
            ({ engine, hits: rawHits, graphObj } = querySqlite(q, capped, { graph, language }));
        }
        const byPath = new Map((graphObj?.nodes || []).map(n => [n.path, n])), seen = new Set(), results = [];
        for (const h of rawHits) {
            const node = byPath.get(h.path);
            if (!node || seen.has(h.path)) continue;
            seen.add(h.path);
            const neighbors = includeNeighbors ? graphObj.neighbors(node.path, 1).slice(0, 6).map(({ node: nb }) => ({ path: nb.path, title: nb.title, type: nb.type, bookId: nb.bookId, page: nb.page })) : [];
            results.push({ path: h.path, title: node.title, type: node.type, kind: node.kind, bookId: node.bookId, wikiId: node.wikiId, articleIndex: node.articleIndex, page: node.page, group: node.group, category: node.category, score: h.score, snippet: h.snippet || '', source: h.source, ...(includeNeighbors ? { neighbors } : {}) });
            if (results.length >= capped) break;
        }
        return { engine, query: q, results };
    }

    async function status(options = {}) {
        const { built } = syncIndex(options);
        const hybrid = hybridEnabled();
        return {
            ...vaultSummary({ store, ...options }),
            engine: hybrid ? 'qmd-hybrid' : (ftsReady ? 'fts5' : 'sqlite'),
            hybridEnabled: hybrid,
            qmdAvailable: await isQmdAvailable(),
            indexedDocs: [...built.files.keys()].filter(k => k.endsWith('.md')).length
        };
    }

    async function close() {
        try { memDb?.close(); } catch {}
        memDb = null;
        try { await qmdStore?.close?.(); } catch {}
        qmdStore = null;
        if (worker && worker.exitCode === null) {
            const w = worker; worker = null;
            await new Promise(resolve => { const t = setTimeout(() => { try { w.kill(); } catch {} resolve(); }, 3000); w.once('exit', () => { clearTimeout(t); resolve(); }); try { w.send({ op: 'close' }); } catch { w.kill(); } });
        }
    }

    return {
        status, search, setHybrid, close,
        exportZip: (options = {}) => exportVaultZip({ store, ...options }),
        summary: (options = {}) => vaultSummary({ store, ...options }),
        graph: (options = {}) => syncIndex(options).graphObj
    };
}
