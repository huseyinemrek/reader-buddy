#!/usr/bin/env node
// Read-only Ink Reader MCP server over newline-delimited JSON-RPC 2.0 stdio (logs only to stderr).
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createVault } from '../ai/vault/search.mjs';
import { fold } from '../reader-core/fold.js';
import { groupSeries } from '../reader-core/order.js';
import { createReadOnlyStore, filterWiki, loadDotEnv, parseCliArgs, positionCutoff } from './mcp-store.mjs';

export { parseCliArgs };

const SERVER_INFO = { name: 'ink-reader', version: '1.0.0' };
const DEFAULT_PROTOCOL = '2025-03-26';

export const TOOLS = [
    { name: 'list_books', description: 'List the user’s books, detected series groupings, format (PDF/EPUB), and live reading progress from Ink Reader.', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Optional substring filter on book title.' } }, additionalProperties: false } },
    { name: 'search_library', description: 'Search across the user’s Ink Reader concept map, book wikis, and notes (SQLite FTS5, read-only).', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Search query (required, 1–260 chars).' }, limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Max results (default 8).' }, spoilerFree: { type: 'boolean', description: 'Hide unread fiction concepts/wiki entries based on live reading progress (default true).' } }, required: ['query'], additionalProperties: false } },
    { name: 'get_book_wiki', description: 'Retrieve a book’s saved encyclopedia wiki. For fiction books, automatically applies spoiler filtering to the user’s live reading progress unless spoilerFree is false.', inputSchema: { type: 'object', properties: { bookId: { type: 'string', description: 'Book ID from list_books.' }, spoilerFree: { type: 'boolean', description: 'Apply live reading-position spoiler filter for fiction books (default true).' }, page: { type: 'integer', minimum: 1, description: 'Optional explicit PDF page limit override.' }, ratio: { type: 'number', minimum: 0, maximum: 1, description: 'Optional explicit EPUB whole-book progress override (0.0–1.0).' } }, required: ['bookId'], additionalProperties: false } },
    { name: 'get_concept_map', description: 'Retrieve the cross-book Knowledge Constellation Map (clusters, series, overarching themes, concepts, cross-book links).', inputSchema: { type: 'object', properties: { spoilerFree: { type: 'boolean', description: 'Filter unread fiction concepts, themes, and cross-book links using live reading progress (default true). Nonfiction books are never filtered.' }, query: { type: 'string', description: 'Optional keyword to filter concepts, themes, and links.' } }, additionalProperties: false } }
];

const seriesList = books => groupSeries(books).filter(g => g.name).map(g => ({ name: g.name, books: g.books.map((b, i) => ({ bookId: b.id, title: b.title, order: i + 1 })) }));

export function createMcpHandler(opts) {
    const store = createReadOnlyStore(opts);

    async function callTool(name, args = {}) {
        if (name === 'list_books') {
            const loc = store.resolve(), q = fold(String(args.query || '').trim()), all = store.books(), wikis = store.wikiBookIds();
            const filtered = q ? all.filter(b => fold(b.title).includes(q)) : all;
            return {
                uid: loc.uid,
                ...(loc.ambiguous ? { hint: `Multiple accounts (${loc.accountCount}) exist. Pass --email <email> or --uid <uid> to select yours.` } : {}),
                totalBooks: filtered.length, series: seriesList(filtered),
                books: filtered.map(b => {
                    const cut = positionCutoff(b), progressPercent = Number(b.progress) || 0;
                    return {
                        id: b.id, title: b.title, format: b.format, kind: b.kind || 'unknown', progressPercent,
                        ...(progressPercent >= 99.5 ? { finished: true } : {}), hasWiki: wikis.has(b.id),
                        readingPosition: b.format === 'pdf' ? { page: cut.page || 0, unread: Boolean(cut.unread) } : { section: cut.section ?? 0, char: cut.char ?? 0, unread: Boolean(cut.unread) }
                    };
                })
            };
        }
        if (name === 'get_book_wiki') {
            const bookId = String(args.bookId || '').trim();
            if (!bookId) throw new Error('bookId is required.');
            const book = store.books().find(b => b.id === bookId);
            if (!book) throw new Error(`Book not found: ${bookId}`);
            const wiki = store.bookWiki(bookId);
            if (!wiki) return { bookId, title: book.title, exists: false, message: 'No saved wiki for this book yet.' };
            const spoilerFree = args.spoilerFree !== false;
            const filtered = filterWiki(wiki, book, { spoilerFree, page: args.page, ratio: args.ratio });
            return { exists: true, bookId, title: book.title, language: wiki.language || 'Türkçe', kind: filtered.effectiveKind, spoilerFree, hiddenArticles: filtered.hiddenArticles, hiddenParagraphs: filtered.hiddenParagraphs, groups: filtered.groups };
        }
        if (name === 'get_concept_map') {
            const raw = store.setting('map', null);
            if (!raw) return { exists: false, message: 'No library concept map built yet.' };
            const spoilerFree = args.spoilerFree !== false, q = fold(String(args.query || '').trim()), books = store.books(), byId = new Map(books.map(b => [b.id, b]));
            const matchQ = text => !q || fold(String(text || '')).includes(q);
            const docs = (raw.documents || []).map((doc, idx) => {
                const book = byId.get(doc.id), cut = spoilerFree && book && doc.kind !== 'nonfiction' && !doc.study ? positionCutoff(book) : { unlimited: true };
                const notes = (doc.notes || []).filter(n => !n?.exercise && (!spoilerFree || cut.unlimited || !cut.unread) && (matchQ(n.title) || matchQ(n.text) || matchQ(doc.title)));
                return { index: idx, id: doc.id, title: doc.title, kind: doc.kind || (doc.study ? 'nonfiction' : 'fiction'), spoilerLocked: Boolean(cut.unread), concepts: notes.map(n => ({ title: n.title || '', kind: n.kind || 'concept', summary: n.text || '', source: n.source })) };
            });
            const themes = (raw.themes || []).filter(t => matchQ(t.title) || matchQ(t.summary)).map(t => ({ title: t.title || '', summary: t.summary || '', books: (t.books || []).map(i => raw.documents[i]?.title).filter(Boolean) }));
            const links = (raw.links || []).filter(l => (!spoilerFree || (!docs[l.from?.book]?.spoilerLocked && !docs[l.to?.book]?.spoilerLocked)) && (matchQ(l.why) || matchQ(l.relation))).map(l => ({ fromBook: raw.documents[l.from?.book]?.title, toBook: raw.documents[l.to?.book]?.title, relation: l.relation || null, why: l.why || '' }));
            return { exists: true, language: raw.language || 'Türkçe', spoilerFree, groups: (raw.groups || []).map(g => ({ title: g.title, books: (g.books || []).map(i => raw.documents[i]?.title).filter(Boolean) })), series: seriesList(books), themes, documents: docs, links };
        }
        if (name === 'search_library') {
            const query = String(args.query || '').trim();
            if (!query || query.length > 260) throw new Error('query must be 1–260 characters.');
            const limit = Math.max(1, Math.min(20, Number(args.limit) || 8)), spoilerFree = args.spoilerFree !== false;
            const hits = [], seen = new Set(), needle = fold(query), books = store.books();
            const add = hit => { const key = `${hit.source}:${hit.bookId || ''}:${hit.title}`; if (!seen.has(key)) { seen.add(key); hits.push(hit); } };
            const map = await callTool('get_concept_map', { spoilerFree, query });
            if (map.exists) {
                for (const t of map.themes || []) add({ source: 'theme', title: t.title, snippet: t.summary, books: t.books });
                for (const d of map.documents || []) for (const c of d.concepts || []) if (fold(c.title).includes(needle) || fold(c.summary).includes(needle)) add({ source: 'concept', bookId: d.id, bookTitle: d.title, title: c.title, snippet: c.summary, loc: c.source });
                for (const l of map.links || []) if (fold(l.why).includes(needle) || fold(l.relation || '').includes(needle)) add({ source: 'link', title: `${l.fromBook} ↔ ${l.toBook}`, relation: l.relation, snippet: l.why });
            }
            for (const bookId of store.wikiBookIds()) {
                const wiki = await callTool('get_book_wiki', { bookId, spoilerFree });
                if (!wiki.exists) continue;
                for (const g of wiki.groups) for (const a of g.articles) {
                    const match = a.paragraphs.find(p => fold(p.text).includes(needle) || fold(p.quote || '').includes(needle));
                    if (fold(a.title).includes(needle) || match) add({ source: 'wiki', bookId, bookTitle: wiki.title, title: a.title, snippet: (match?.text || a.paragraphs[0]?.text || '').slice(0, 240) });
                }
            }
            if (hits.length < limit) {
                // Live SQLite search on vault notes; skip unread fiction wiki files when spoilerFree is true.
                const res = await store.withDbAsync(db => {
                    const v = createVault({ store: { db, books: () => books, notes: () => store.notes(), setting: (k, d) => k === 'vault_hybrid' ? false : store.setting(k, d) } });
                    return v.search(query, { limit: limit * 2, includeNeighbors: false }).finally(() => void v.close());
                });
                for (const h of res?.results || []) {
                    // Fiction wikis are already searched with spoiler filtering via get_book_wiki above.
                    if (spoilerFree && h.type === 'wiki' && h.kind === 'fiction') continue;
                    add({ source: h.source, path: h.path, bookId: h.bookId, title: h.title, snippet: h.snippet });
                }
            }
            return { query, spoilerFree, count: Math.min(limit, hits.length), results: hits.slice(0, limit) };
        }
        throw new Error(`Unknown tool: ${name}`);
    }

    async function listResources() {
        const books = store.books(), wikis = store.wikiBookIds();
        return {
            resources: [
                { uri: 'reader://library/index', name: 'Ink Reader Library Index', description: 'Overview of books, detected series, and current reading progress.', mimeType: 'text/markdown' },
                ...books.filter(b => wikis.has(b.id)).map(b => ({ uri: `reader://book/${encodeURIComponent(b.id)}/wiki`, name: `${b.title} — Wiki`, description: 'Spoiler-filtered encyclopedia wiki for this book.', mimeType: 'text/markdown' }))
            ]
        };
    }

    async function readResource(uri) {
        if (uri === 'reader://library/index') {
            const data = await callTool('list_books', {});
            const lines = [`# Ink Reader Library (${data.totalBooks} books)`, ''];
            if (data.series.length) lines.push('## Series', '', ...data.series.map(s => `- **${s.name}**: ${s.books.map(b => `${b.order}. ${b.title}`).join(' · ')}`), '');
            lines.push('## Books', '', ...data.books.map(b => `- **${b.title}** (\`${b.id}\`) · ${b.format.toUpperCase()} · ${b.kind} · %${Math.round(b.progressPercent)}${b.hasWiki ? ' · Wiki ready' : ''}`));
            return { contents: [{ uri, mimeType: 'text/markdown', text: lines.join('\n') }] };
        }
        const match = /^reader:\/\/book\/([^/]+)\/wiki$/u.exec(String(uri || ''));
        if (!match) throw new Error(`Unknown resource URI: ${uri}`);
        const data = await callTool('get_book_wiki', { bookId: decodeURIComponent(match[1]), spoilerFree: true });
        if (!data.exists) throw new Error(data.message);
        const lines = [`# ${data.title} — Wiki`, `Kind: ${data.kind} · Language: ${data.language}`, ''];
        for (const g of data.groups) {
            lines.push(`## ${g.title}`, '');
            for (const a of g.articles) {
                lines.push(`### ${a.title}`, '');
                for (const p of a.paragraphs) { lines.push(p.text, ''); if (p.quote) lines.push(`> ${p.quote} (${p.source || ''})`, ''); }
            }
        }
        return { contents: [{ uri, mimeType: 'text/markdown', text: lines.join('\n') }] };
    }

    async function handleMessage(msg) {
        if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' } };
        const { id, method, params = {} } = msg, isNotification = id === undefined;
        try {
            if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL, capabilities: { tools: {}, resources: {} }, serverInfo: SERVER_INFO } };
            if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
            if (method === 'ping') return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
            if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
            if (method === 'tools/call') {
                try { return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(await callTool(params.name, params.arguments || {}), null, 2) }] } }; }
                catch (err) { return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: err.message || String(err) }], isError: true } }; }
            }
            if (method === 'resources/list') return { jsonrpc: '2.0', id, result: await listResources() };
            if (method === 'resources/read') return { jsonrpc: '2.0', id, result: await readResource(params.uri) };
            return isNotification ? null : { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
        } catch (err) { return isNotification ? null : { jsonrpc: '2.0', id, error: { code: -32603, message: err.message || 'Internal error' } }; }
    }

    return { handleMessage, callTool, listResources, readResource };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    loadDotEnv();
    const handler = createMcpHandler(parseCliArgs(process.argv.slice(2)));
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', async line => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg;
        try { msg = JSON.parse(trimmed); }
        catch { process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`); return; }
        const reply = await handler.handleMessage(msg);
        if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
    });
    rl.on('error', err => process.stderr.write(`[ink-reader-mcp] stdin error: ${err.message}\n`));
}
