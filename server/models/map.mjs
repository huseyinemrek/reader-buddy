// Persistence layer for the library map: flat normalized SQL tables, snapshot versions, kind cache, and graph assembly.
import crypto from 'node:crypto';
import { subjectKey } from '../../reader-core/wiki/names.js';

const parseJson = (value, fallback = null) => {
    if (typeof value !== 'string' || !value) return fallback;
    try { return JSON.parse(value); } catch { return fallback; }
};
const versionId = (created, json) => `${created}-${crypto.createHash('sha256').update(json).digest('hex').slice(0, 8)}`;
const refSource = (format, section) => `${format === 'pdf' ? 'P' : 'C'}${Math.max(1, (section ?? 0) + 1)}`;
const makePos = (format, section, char, total) => format === 'pdf'
    ? { pdf: true, page: (section ?? 0) + 1, totalPages: total || null, ratio: total ? Math.min(1, ((section ?? 0) + 1) / total) : null }
    : { pdf: false, section: section ?? 0, sectionChar: char || 0, ratio: total ? Math.min(1, (section ?? 0) / Math.max(1, total)) : null };

export function openMap(store) {
    const { db } = store, sql = new Map();
    const run = text => { if (!sql.has(text)) sql.set(text, db.prepare(text)); return sql.get(text); };

    function state() {
        const row = run('SELECT * FROM map_state WHERE id = 1').get();
        if (!row) return null;
        return {
            language: row.language,
            contextMode: row.context_mode,
            provider: row.provider,
            model: row.model,
            status: row.status,
            message: parseJson(row.message, row.message || null),
            limited: Boolean(row.limited),
            created: row.created,
            started: row.started,
            calls: row.calls,
            progress: parseJson(row.progress, null),
            updateStats: parseJson(row.update_stats, null)
        };
    }

    function saveState(next) {
        const cur = state() || {};
        const merged = {
            language: next.language ?? cur.language ?? 'Türkçe',
            contextMode: next.contextMode === 'auto-compact' ? 'auto-compact' : (next.contextMode === 'stateless' ? 'stateless' : cur.contextMode || 'stateless'),
            provider: next.provider !== undefined ? next.provider : (cur.provider ?? null),
            model: next.model !== undefined ? next.model : (cur.model ?? null),
            status: next.status ?? cur.status ?? 'idle',
            message: next.message !== undefined ? (next.message == null ? null : typeof next.message === 'string' ? next.message : JSON.stringify(next.message)) : (cur.message == null ? null : typeof cur.message === 'string' ? cur.message : JSON.stringify(cur.message)),
            limited: (next.limited ?? cur.limited) ? 1 : 0,
            created: next.created !== undefined ? next.created : (cur.created ?? null),
            started: next.started !== undefined ? next.started : (cur.started ?? null),
            calls: next.calls ?? cur.calls ?? 0,
            progress: next.progress !== undefined ? (next.progress ? JSON.stringify(next.progress) : null) : (cur.progress ? JSON.stringify(cur.progress) : null),
            updateStats: next.updateStats !== undefined ? (next.updateStats ? JSON.stringify(next.updateStats) : null) : (cur.updateStats ? JSON.stringify(cur.updateStats) : null)
        };
        run(`INSERT INTO map_state (id, language, context_mode, provider, model, status, message, limited, created, started, calls, progress, update_stats)
             VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (id) DO UPDATE SET
               language = excluded.language, context_mode = excluded.context_mode, provider = excluded.provider, model = excluded.model,
               status = excluded.status, message = excluded.message, limited = excluded.limited, created = excluded.created,
               started = excluded.started, calls = excluded.calls, progress = excluded.progress, update_stats = excluded.update_stats`)
            .run(merged.language, merged.contextMode, merged.provider, merged.model, merged.status, merged.message, merged.limited, merged.created, merged.started, merged.calls, merged.progress, merged.updateStats);
        return state();
    }

    function clearTables() {
        for (const table of ['map_links', 'map_theme_refs', 'map_themes', 'map_topic_items', 'map_topic_groups', 'map_group_books', 'map_groups', 'map_section_books', 'map_sections', 'map_series_books', 'map_series', 'map_editions', 'map_books']) {
            db.exec(`DELETE FROM ${table}`);
        }
    }

    /** Replaces the active normalized map graph from synthesized data while keeping `map_versions` and `book_notes`. */
    function saveGraph(graph, meta = null) {
        store.atOnce(() => {
            clearTables();
            const docs = graph.documents || [];
            const insBook = run(`INSERT INTO map_books (book, position, wiki_id, kind, course, auto_course, duplicate_of, reused_wiki, parts, processed, total, read, total_pages, unfinished, blank, reviewed_by, content_sig, wiki_sig, file_meta, file_sha256, language)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
            docs.forEach((doc, i) => {
                insBook.run(
                    doc.id, i, doc.wikiDbId ?? null, doc.kind || 'unknown', doc.course || null, doc.autoCourse || null,
                    doc.duplicateOf || null, doc.reusedWiki ? 1 : 0, doc.parts || 0, doc.processed || 0, doc.total || 0,
                    doc.read || 0, doc.totalPages ?? null, doc.unfinished || 0, JSON.stringify(doc.blank || []),
                    JSON.stringify(doc.reviewedBy || []), doc.contentSig || null, doc.wikiSig || null,
                    doc.fileMeta || null, doc.fileSha256 || null, doc.language || graph.language || 'Türkçe'
                );
            });
            const bookIdAt = idx => docs[idx]?.id || null;
            const saveNamedBooks = (items, headSql, linkSql) => {
                const head = run(headSql), link = run(linkSql);
                (items || []).forEach((item, pos) => {
                    const id = Number(head.run(pos, item.title).lastInsertRowid);
                    for (const idx of item.books || []) { const bid = bookIdAt(idx); if (bid) link.run(id, bid); }
                });
            };
            saveNamedBooks(graph.groups, 'INSERT INTO map_groups (position, title) VALUES (?, ?)', 'INSERT OR IGNORE INTO map_group_books (grp, book) VALUES (?, ?)');
            saveNamedBooks(graph.maps, 'INSERT INTO map_sections (position, title) VALUES (?, ?)', 'INSERT OR IGNORE INTO map_section_books (section, book) VALUES (?, ?)');
            const insSeries = run('INSERT INTO map_series (position, name) VALUES (?, ?)'), insSeriesBook = run('INSERT OR IGNORE INTO map_series_books (series, book, position) VALUES (?, ?, ?)');
            (graph.series || []).forEach((s, pos) => {
                const sid = Number(insSeries.run(pos, s.name).lastInsertRowid);
                (s.books || []).forEach((m, i) => {
                    const bid = m.bookId || bookIdAt(m.book);
                    if (bid && docs.some(d => d.id === bid)) insSeriesBook.run(sid, bid, m.order || i + 1);
                });
            });
            const insLink = run('INSERT INTO map_links (from_book, from_note, from_article, to_book, to_note, to_article, relation, why, edition_match) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
            const wikiByBook = new Map();
            const notesByBook = new Map();
            const noteIdAt = (bid, idx) => {
                if (!notesByBook.has(bid)) {
                    const wid = wikiByBook.get(bid) ?? run('SELECT id FROM wikis WHERE book = ? AND current = 1').get(bid)?.id ?? null;
                    wikiByBook.set(bid, wid);
                    notesByBook.set(bid, wid ? run('SELECT id FROM book_notes WHERE wiki = ? ORDER BY place, id').all(wid).map(n => n.id) : []);
                }
                return notesByBook.get(bid)[idx] ?? null;
            };
            const resolveRef = side => {
                if (!side) return null;
                const bid = side.bookId || bookIdAt(side.book);
                if (!bid) return null;
                const note = side.noteId ?? (side.note != null ? noteIdAt(bid, side.note) : null);
                return { book: bid, note, article: side.articleId ?? side.wikiEntryId ?? null };
            };
            for (const link of graph.links || []) {
                const a = resolveRef(link.from), b = resolveRef(link.to);
                if (!a || !b || a.book === b.book) continue;
                insLink.run(a.book, a.note, a.article, b.book, b.note, b.article, link.relation || null, link.why || '', link.editionMatch ? 1 : 0);
            }
            const insTheme = run('INSERT INTO map_themes (position, title, summary) VALUES (?, ?, ?)'), insRef = run('INSERT INTO map_theme_refs (theme, position, book, note, article) VALUES (?, ?, ?, ?, ?)');
            (graph.themes || []).forEach((theme, pos) => {
                const tid = Number(insTheme.run(pos, theme.title, theme.summary || '').lastInsertRowid);
                (theme.refs || []).forEach((ref, rPos) => {
                    const r = resolveRef(ref);
                    if (r) insRef.run(tid, rPos, r.book, r.note, r.article);
                });
            });
            const insTg = run('INSERT INTO map_topic_groups (position, title, is_general) VALUES (?, ?, ?)'), insTi = run('INSERT INTO map_topic_items (grp, position, book, title, source, article) VALUES (?, ?, ?, ?, ?, ?)');
            (graph.topicIndex || []).forEach((grp, pos) => {
                const gid = Number(insTg.run(pos, grp.title, grp.isGeneral ? 1 : 0).lastInsertRowid);
                (grp.items || []).forEach((item, iPos) => {
                    if (item.bookId && docs.some(d => d.id === item.bookId)) {
                        insTi.run(gid, iPos, item.bookId, item.title, item.source || null, item.articleId ?? null);
                    }
                });
            });
            const insEd = run('INSERT OR REPLACE INTO map_editions (book_a, book_b, same_work) VALUES (?, ?, ?)');
            for (const pair of graph.editionPairs || []) {
                const [a, b] = (pair.books || []).slice().sort();
                if (a && b && a !== b && docs.some(d => d.id === a) && docs.some(d => d.id === b)) insEd.run(a, b, pair.sameWork ? 1 : 0);
            }
            if (meta) saveState(meta);
        });
    }

    /** Rebuilds the UI/API graph view from normalized SQL tables, reading book notes and wiki entries in place. */
    function loadGraph() {
        const st = state();
        const rows = run(`SELECT mb.*, b.title, b.format FROM map_books mb JOIN books b ON b.id = mb.book ORDER BY mb.position`).all();
        if (!rows.length) return null;
        const bookIdx = new Map(rows.map((r, i) => [r.book, i]));
        const noteIdxById = new Map(), noteById = new Map(), articleRefById = new Map(), wikiArticlesByBook = new Map();
        const documents = rows.map((r, i) => {
            const pdf = r.format === 'pdf';
            const wikiId = r.wiki_id ?? run('SELECT id FROM wikis WHERE book = ? AND current = 1').get(r.book)?.id ?? null;
            const noteRows = wikiId && !r.duplicate_of ? run('SELECT * FROM book_notes WHERE wiki = ? ORDER BY place, id').all(wikiId) : [];
            const notes = noteRows.map((n, j) => {
                noteIdxById.set(n.id, j);
                noteById.set(n.id, { book: i, note: j, title: n.title, wikiArticleId: n.article });
                return { id: n.id, title: n.title, ...(n.kind ? { kind: n.kind } : {}), text: n.text, quote: n.quote, source: refSource(r.format, n.section), pos: makePos(r.format, n.section, n.char, r.total_pages || r.total), ...(n.article ? { articleId: n.article } : {}) };
            });
            const localLinks = wikiId && !r.duplicate_of
                ? run(`SELECT t.note, t.other, t.relation, t.why FROM book_note_ties t JOIN book_notes n ON n.id = t.note WHERE n.wiki = ? ORDER BY t.id`).all(wikiId)
                    .map(t => ({ from: noteIdxById.get(t.note), to: noteIdxById.get(t.other), relation: t.relation, why: t.why || '' }))
                    .filter(l => l.from != null && l.to != null && l.from !== l.to)
                : [];
            const themes = wikiId && !r.duplicate_of
                ? run('SELECT title, text, quote, section, char FROM book_themes WHERE wiki = ? ORDER BY place, id').all(wikiId)
                    .map(th => ({ title: th.title, summary: th.text, source: refSource(r.format, th.section), quote: th.quote, pos: makePos(r.format, th.section, th.char, r.total_pages || r.total) }))
                : [];
            const topics = wikiId && !r.duplicate_of && r.kind === 'nonfiction'
                ? run('SELECT title, article, section, char FROM book_topics WHERE wiki = ? ORDER BY place, id').all(wikiId)
                    .map(tp => ({ title: tp.title, source: refSource(r.format, tp.section), ...(tp.article ? { wikiArticle: tp.article } : {}), pos: makePos(r.format, tp.section, tp.char, r.total_pages || r.total) }))
                : [];
            const artRows = wikiId
                ? run(`SELECT a.id, a.place, a.topic, a.title, f.text, f.quote, f.section, f.char
                       FROM wiki_articles a LEFT JOIN wiki_facts f ON f.id = (SELECT id FROM wiki_facts WHERE article = a.id ORDER BY section, char, place LIMIT 1)
                       WHERE a.wiki = ? ORDER BY a.place, a.id`).all(wikiId)
                : [];
            wikiArticlesByBook.set(r.book, artRows);
            artRows.forEach((a, idx) => {
                articleRefById.set(a.id, { book: i, bookId: r.book, wikiId, wikiEntryId: a.id, articleIndex: idx, wikiTitle: a.title, page: pdf ? (a.section ?? 0) + 1 : null, pos: makePos(r.format, a.section, a.char, r.total_pages || r.total) });
            });
            return {
                id: r.book, title: r.title, pdf, format: r.format, kind: r.kind || 'unknown',
                ...(wikiId ? { wikiDbId: wikiId } : {}),
                ...(r.course ? { course: r.course } : {}), ...(r.auto_course ? { autoCourse: r.auto_course } : {}),
                ...(r.duplicate_of ? { duplicateOf: r.duplicate_of } : {}), ...(r.reused_wiki ? { reusedWiki: true } : {}),
                parts: r.parts, processed: r.processed, total: r.total, read: r.read, totalPages: r.total_pages || r.total || 1,
                ...(r.unfinished ? { unfinished: r.unfinished } : {}), blank: parseJson(r.blank, []),
                reviewedBy: parseJson(r.reviewed_by, []), contentSig: r.content_sig, wikiSig: r.wiki_sig,
                fileMeta: r.file_meta, fileSha256: r.file_sha256, language: r.language || st?.language || 'Türkçe',
                notes, ...(localLinks.length ? { links: localLinks } : {}), ...(themes.length ? { themes } : {}), ...(topics.length ? { topics } : {})
            };
        });
        const sideOf = (bid, noteId, articleId) => {
            if (articleId && articleRefById.has(articleId)) { const { articleId: _, ...ref } = articleRefById.get(articleId); return ref; }
            if (noteId && noteById.has(noteId)) { const n = noteById.get(noteId); return { book: n.book, note: n.note }; }
            return bookIdx.has(bid) ? { book: bookIdx.get(bid) } : null;
        };
        const groups = run('SELECT id, title FROM map_groups ORDER BY position, id').all().map(g => ({
            title: g.title, books: run('SELECT book FROM map_group_books WHERE grp = ?').all(g.id).map(x => bookIdx.get(x.book)).filter(x => x != null).sort((a, b) => a - b)
        })).filter(g => g.books.length);
        const maps = run('SELECT id, title FROM map_sections ORDER BY position, id').all().map(m => ({
            title: m.title, books: run('SELECT book FROM map_section_books WHERE section = ?').all(m.id).map(x => bookIdx.get(x.book)).filter(x => x != null).sort((a, b) => a - b)
        })).filter(m => m.books.length);
        const series = run('SELECT id, name FROM map_series ORDER BY position, id').all().map(s => ({
            name: s.name, books: run('SELECT book, position FROM map_series_books WHERE series = ? ORDER BY position').all(s.id).map(m => ({ book: bookIdx.get(m.book), bookId: m.book, order: m.position })).filter(m => m.book != null)
        })).filter(s => s.books.length >= 2);
        const links = run('SELECT * FROM map_links ORDER BY id').all().map(l => {
            const from = sideOf(l.from_book, l.from_note, l.from_article), to = sideOf(l.to_book, l.to_note, l.to_article);
            if (!from || !to) return null;
            return { from, to, ...(l.relation ? { relation: l.relation } : {}), why: l.why, ...(l.edition_match ? { editionMatch: true } : {}) };
        }).filter(Boolean);
        const themes = run('SELECT * FROM map_themes ORDER BY position, id').all().map(th => {
            const refs = run('SELECT * FROM map_theme_refs WHERE theme = ? ORDER BY position, id').all(th.id).map(r => sideOf(r.book, r.note, r.article)).filter(Boolean);
            return { title: th.title, summary: th.summary, refs, books: [...new Set(refs.map(r => r.book))] };
        }).filter(th => th.refs.length);
        const topicIndex = run('SELECT * FROM map_topic_groups ORDER BY position, id').all().map(g => {
            const items = run('SELECT * FROM map_topic_items WHERE grp = ? ORDER BY position, id').all(g.id).map(it => {
                const ref = it.article && articleRefById.get(it.article);
                return { title: it.title, bookId: it.book, ...(it.source ? { source: it.source } : {}), wikiArticle: ref?.wikiTitle || null, ...(ref ? { wikiRef: { bookId: ref.bookId, wikiId: ref.wikiId, articleIndex: ref.articleIndex, articleTitle: ref.wikiTitle } } : {}) };
            });
            return { title: g.title, isGeneral: Boolean(g.is_general), books: [...new Set(items.map(it => it.bookId))], items };
        }).filter(g => g.items.length);
        const editionPairs = run('SELECT * FROM map_editions ORDER BY book_a, book_b').all().map(e => ({ books: [e.book_a, e.book_b], sameWork: Boolean(e.same_work) }));
        const wikiEntries = documents.flatMap((doc, idx) => (wikiArticlesByBook.get(doc.id) || []).map((a, articleIndex) => ({
            id: a.id, wikiId: doc.wikiDbId, bookId: doc.id, bookIds: [doc.id], bookTitle: doc.title,
            articleIndex, title: a.title, category: a.topic, excerpt: a.text || '', quote: a.quote || '',
            page: doc.pdf ? (a.section ?? 0) + 1 : null, pos: makePos(doc.format, a.section, a.char, doc.totalPages), key: subjectKey(a.title), bookIndex: idx
        })));
        return {
            groups, ...(maps.length ? { maps } : {}), ...(themes.length ? { themes } : {}), ...(series.length ? { series } : {}),
            ...(topicIndex.length ? { topicIndex } : {}), links, ...(editionPairs.length ? { editionPairs } : {}),
            documents, wikiEntries, language: st?.language || 'Türkçe', contextMode: st?.contextMode || 'stateless',
            provider: st?.provider || null, model: st?.model || null, created: st?.created || 0, updateStats: st?.updateStats || null
        };
    }

    const bookSummaries = () => run('SELECT mb.book AS id, mb.kind, mb.course, mb.auto_course AS autoCourse, b.title FROM map_books mb JOIN books b ON b.id = mb.book ORDER BY mb.position').all();
    const listVersions = () => run('SELECT id, created, meta FROM map_versions ORDER BY created DESC, id DESC').all().map(r => ({ id: r.id, created: r.created, meta: parseJson(r.meta, {}) }));
    const getVersion = id => { const r = run('SELECT id, created, meta, graph FROM map_versions WHERE id = ?').get(id); return r ? { id: r.id, created: r.created, meta: parseJson(r.meta, {}), graph: parseJson(r.graph, null) } : null; };
    const saveVersion = ({ id, created, meta, graph }) => { const json = typeof graph === 'string' ? graph : JSON.stringify(graph); const vid = id || versionId(created, json); run('INSERT OR REPLACE INTO map_versions (id, created, meta, graph) VALUES (?, ?, ?, ?)').run(vid, created, typeof meta === 'string' ? meta : JSON.stringify(meta), json); return vid; };
    const deleteVersion = id => run('DELETE FROM map_versions WHERE id = ?').run(id).changes > 0;
    const getKind = (book, digest) => { const r = run('SELECT digest, kind FROM map_kinds WHERE book = ?').get(book); return r && (!digest || r.digest === digest) ? r.kind : null; };
    const saveKind = (book, digest, kind) => run('INSERT INTO map_kinds (book, digest, kind) VALUES (?, ?, ?) ON CONFLICT (book) DO UPDATE SET digest = excluded.digest, kind = excluded.kind').run(book, digest, kind);
    const getCache = (book, digest) => { const r = run('SELECT data, reviewed_by FROM map_cache WHERE book = ? AND digest = ?').get(book, digest); return r ? { data: parseJson(r.data, null), reviewedBy: r.reviewed_by } : null; };
    const saveCache = (book, digest, data, reviewedBy = null) => run('INSERT OR REPLACE INTO map_cache (book, digest, data, reviewed_by) VALUES (?, ?, ?, ?)').run(book, digest, JSON.stringify(data), reviewedBy);
    const forget = () => store.atOnce(() => { clearTables(); db.exec('DELETE FROM map_state; DELETE FROM map_versions; DELETE FROM map_cache;'); });

    return { state, saveState, saveGraph, loadGraph, bookSummaries, listVersions, getVersion, saveVersion, deleteVersion, getKind, saveKind, getCache, saveCache, forget };
}
