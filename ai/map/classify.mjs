// Classifies library books into fiction, nonfiction, or unknown across three stages: catalog, opening sample, and optional web search.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { taggedLines } from '../wiki/tagged.mjs';
import { classifyPrompt, MAP_SYSTEM } from './prompts.mjs';

const VALID_KINDS = new Set(['fiction', 'nonfiction', 'unknown']);
const UNSAFE_QUERY = /[@\\/]|\bwww\.|\.(?:pdf|epub|htmlz?|zip)$|\b(?:token|password|api[_-]?key)\s*[:=]|(?:\d[ .()_-]*){9}/iu;
const clean = value => String(value || '').replace(/\s+/gu, ' ').trim();

export function kindDigestOf(book, fileMeta = '') {
    return crypto.createHash('sha256').update(JSON.stringify(['kind-v2', book.title, book.source_name || book.file, book.added, fileMeta])).digest('hex');
}

function parseKinds(answer, items) {
    const map = new Map(), validIds = new Set(items.map(it => it.id));
    for (const { tag, text } of taggedLines(answer)) {
        if (tag !== 'kind') continue;
        const [rawId, raw] = text.split(/\s*\|\s*/u);
        const id = rawId?.trim(), kind = clean(raw).toLowerCase();
        if (id && validIds.has(id) && VALID_KINDS.has(kind)) map.set(id, kind);
    }
    return map;
}

/** Reads up to 4 opening units (max 800 chars) without triggering OCR. */
async function openingSample(book, texts, signal) {
    try {
        const lines = await texts.lines(book);
        if (!lines.length || (lines.length === 1 && !lines[0])) return '';
        let sample = '', units = 0;
        for (const line of lines) {
            signal?.throwIfAborted();
            if (/^=== (?:page|chapter) /u.test(line)) {
                units += 1;
                if (units > 4) break;
                continue;
            }
            if (!line.trim()) continue;
            sample = clean(`${sample} ${line}`).slice(0, 800);
            if (sample.length >= 800) break;
        }
        return sample;
    } catch {
        signal?.throwIfAborted();
        return '';
    }
}

/** Catalog evidence gathered from the store record and existing text file headings (never queues OCR). */
async function catalogOf(book, texts, signal) {
    const headings = [];
    try {
        const lines = await texts.lines(book);
        for (const line of lines) {
            signal?.throwIfAborted();
            const match = /^=== (?:page|chapter) \d+:\s*(.+?)\s*===$/u.exec(line);
            if (match?.[1]) headings.push(clean(match[1]).slice(0, 80));
            if (headings.length >= 6) break;
        }
    } catch {
        signal?.throwIfAborted();
    }
    const metadata = {};
    if (book.kind) metadata.type = clean(book.kind).slice(0, 160);
    if (book.source_name && clean(book.source_name) !== clean(book.title)) metadata.file = clean(book.source_name).slice(0, 160);
    return { title: clean(book.title).slice(0, 350), metadata: Object.keys(metadata).length ? metadata : undefined, headings };
}

/** Runs 3-stage classification on a batch of books (<=40 recommended) and returns an array of kinds matching `books`. */
export async function classifyBatch(books, { texts, run, searchWeb, web = true, signal }) {
    const items = [];
    for (const [i, book] of books.entries()) {
        signal?.throwIfAborted();
        items.push({ id: `B${i}`, book, ...await catalogOf(book, texts, signal) });
    }
    const kinds = new Map();
    const askStage = async (subset, stage) => {
        let pending = subset;
        for (let attempt = 0; attempt < 2 && pending.length; attempt += 1) {
            signal?.throwIfAborted();
            const answer = await run({ system: MAP_SYSTEM, prompt: classifyPrompt(pending, stage) });
            const parsed = parseKinds(answer, pending);
            for (const [id, kind] of parsed) kinds.set(id, kind);
            pending = pending.filter(it => !parsed.has(it.id));
        }
        if (stage === 'catalog' && subset.some(it => !kinds.has(it.id))) {
            if (!subset.some(it => kinds.has(it.id))) throw Object.assign(new Error('noKinds'), { status: 422, key: 'server.noKinds' });
        }
    };

    await askStage(items, 'catalog');

    const unknownAfterCatalog = items.filter(it => kinds.get(it.id) === 'unknown');
    if (unknownAfterCatalog.length) {
        const samples = [];
        for (const it of unknownAfterCatalog) {
            const sample = await openingSample(it.book, texts, signal);
            if (sample) samples.push({ ...it, sample });
        }
        await askStage(samples, 'sample');
    }

    if (web && typeof searchWeb === 'function') {
        // Only the sanitized catalog title crosses the web boundary; never author, TOC, or sample text.
        const pending = items.filter(it => kinds.get(it.id) === 'unknown' && it.title && !UNSAFE_QUERY.test(it.title));
        const queries = [...new Set(pending.map(it => it.title))];
        const hits = new Map();
        const worker = async () => {
            while (queries.length) {
                signal?.throwIfAborted();
                const query = queries.shift();
                const timeout = AbortSignal.timeout(5000);
                const merged = signal ? AbortSignal.any([signal, timeout]) : timeout;
                try {
                    const res = await searchWeb(query, { limit: 2, signal: merged });
                    const results = (res?.results || []).slice(0, 2).map(r => ({
                        title: clean(r?.title).slice(0, 120),
                        snippet: clean(r?.snippet).slice(0, 240)
                    })).filter(r => r.title || r.snippet);
                    if (results.length) hits.set(query, results);
                } catch {
                    signal?.throwIfAborted();
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(3, queries.length) }, worker));
        const withHits = pending.filter(it => hits.has(it.title)).map(it => ({ ...it, results: hits.get(it.title) }));
        await askStage(withHits, 'web');
    }

    return items.map(it => kinds.get(it.id) || 'unknown');
}

/** Classifies missing (and optionally retried unknown, or all when `all` is true) books and saves digests into `map_kinds`. */
export async function classifyLibrary({ store, map, texts, fileOf = b => b.file, run, searchWeb, web = true, retry = [], all = false, signal }) {
    const retrySet = new Set(retry);
    const books = store.books();
    const fileMeta = async book => {
        try {
            const st = await fs.stat(fileOf(book));
            return `${st.size}:${Math.trunc(st.mtimeMs)}`;
        } catch { return ''; }
    };
    const known = [];
    const missing = [];
    for (const book of books) {
        const digest = kindDigestOf(book, await fileMeta(book));
        const cached = map.getKind(book.id, digest);
        if (!all && cached && (cached !== 'unknown' || !retrySet.has(book.id))) {
            known.push({ id: book.id, kind: cached });
        } else {
            missing.push({ book, digest });
        }
    }
    for (let i = 0; i < missing.length; i += 80) {
        signal?.throwIfAborted();
        const slice = missing.slice(i, i + 80);
        const kinds = await classifyBatch(slice.map(x => x.book), { texts, run, searchWeb, web, signal });
        slice.forEach(({ book, digest }, idx) => {
            const current = store.book(book.id);
            if (!current || current.title !== book.title) throw Object.assign(new Error('titleChanged'), { status: 409, key: 'server.titleChanged' });
            map.saveKind(book.id, digest, kinds[idx]);
            known.push({ id: book.id, kind: kinds[idx] });
        });
    }
    return known;
}
