// Brings the saved library map, its version snapshots, and cached reading notes over from the legacy reader.db without rewriting content.
import { subjectKey } from '../../../reader-core/wiki/names.js';
import { openMap } from '../../models/map.mjs';

const parse = (raw, fallback = null) => { try { return typeof raw === 'string' ? JSON.parse(raw) : (raw ?? fallback); } catch { return fallback; } };
const sectionOf = (pos, source) => {
    if (Number.isInteger(pos?.section) && pos.section >= 0) return pos.section;
    const match = /^[PC](\d+)$/iu.exec(String(source || ''));
    if (match) return Math.max(0, Number(match[1]) - 1);
    return Math.max(0, (Number(pos?.page) || 1) - 1);
};
const charOf = pos => Math.max(0, Number(pos?.sectionChar) || 0);

/** Ensures a book has a wiki row for imported map notes without replacing an existing current wiki. */
function wikiFor(db, bookId, doc, fallbackLang) {
    const existing = db.prepare('SELECT id FROM wikis WHERE book = ? AND current = 1').get(bookId);
    if (existing) return existing.id;
    const kind = doc.kind === 'nonfiction' ? 'nonfiction' : 'fiction';
    const res = db.prepare('INSERT INTO wikis (book, current, kind, language, model, created) VALUES (?, 1, ?, ?, ?, ?)').run(bookId, kind, doc.language || fallbackLang || 'Türkçe', null, Date.now());
    return Number(res.lastInsertRowid);
}

/** Imports legacy `library_maps`, `library_map_versions`, and `library_notes` into the new normalized tables. */
export function importMap(old, store) {
    const { db } = store, map = openMap(store), has = id => Boolean(store.book(id));
    const counts = { books: 0, concepts: 0, localLinks: 0, links: 0, themes: 0, topics: 0, groups: 0, sections: 0, series: 0, versions: 0, kinds: 0, cached: 0 };

    const mapRow = old.prepare('SELECT state, graph FROM library_maps LIMIT 1').get();
    const state = parse(mapRow?.state, null);
    const graph = parse(mapRow?.graph, null);

    store.atOnce(() => {
        if (state || graph) {
            const lang = graph?.language || state?.language || 'Türkçe';
            const docs = Array.isArray(graph?.documents) ? graph.documents : [];
            const noteIdMap = new Map();       // `${oldDocIdx}:${oldNoteIdx}` -> book_notes.id
            const articleLookup = new Map();   // `${bookId}:${subjectKey}` -> wiki_articles.id
            const bookIdByIdx = new Map();
            const docByIdx = new Map();

            const insBook = db.prepare(`INSERT OR REPLACE INTO map_books (book, position, wiki_id, kind, course, auto_course, duplicate_of, reused_wiki, parts, processed, total, read, total_pages, unfinished, blank, reviewed_by, content_sig, wiki_sig, file_meta, file_sha256, language)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
            const insNote = db.prepare('INSERT INTO book_notes (wiki, place, title, kind, text, quote, section, char, article) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
            const insTie = db.prepare('INSERT OR IGNORE INTO book_note_ties (note, other, relation, why) VALUES (?, ?, ?, ?)');
            const insThemeNote = db.prepare('INSERT INTO book_themes (wiki, place, title, text, quote, section, char) VALUES (?, ?, ?, ?, ?, ?, ?)');
            const insTopicNote = db.prepare('INSERT INTO book_topics (wiki, place, title, article, section, char) VALUES (?, ?, ?, ?, ?, ?)');

            const loadArticles = (bookId, wikiId) => {
                for (const a of db.prepare('SELECT id, title FROM wiki_articles WHERE wiki = ? ORDER BY place, id').all(wikiId)) {
                    const key = `${bookId}:${subjectKey(a.title)}`;
                    if (!articleLookup.has(key)) articleLookup.set(key, a.id);
                }
            };
            const findArticle = (bookId, wikiId, title) => {
                if (!title) return null;
                const direct = articleLookup.get(`${bookId}:${subjectKey(title)}`);
                if (direct) return direct;
                // Fallback across earlier wikis of the same book when a legacy map links to a renamed/earlier entry.
                for (const a of db.prepare('SELECT a.id, a.title FROM wiki_articles a JOIN wikis w ON w.id = a.wiki WHERE w.book = ? ORDER BY w.current DESC, w.created DESC').all(bookId)) {
                    if (subjectKey(a.title) === subjectKey(title)) return a.id;
                }
                return null;
            };

            docs.forEach((doc, i) => {
                if (!doc?.id || !has(doc.id)) return;
                bookIdByIdx.set(i, doc.id);
                docByIdx.set(i, doc);
                const wikiId = wikiFor(db, doc.id, doc, lang);
                loadArticles(doc.id, wikiId);
                insBook.run(
                    doc.id, i, wikiId, doc.kind || 'unknown', doc.course || null, doc.autoCourse || null,
                    doc.duplicateOf || null, doc.reusedWiki ? 1 : 0, doc.parts || 0, doc.processed || 0,
                    doc.total || 0, doc.read || 0, doc.totalPages ?? doc.total ?? null, doc.unfinished || 0,
                    JSON.stringify(doc.blank || []), JSON.stringify(doc.reviewedBy || []), doc.contentSig || null,
                    doc.wikiSig || null, doc.fileMeta || null, doc.fileSha256 || null, doc.language || lang
                );
                counts.books += 1;

                if (doc.duplicateOf) return;
                const hasExistingNotes = db.prepare('SELECT 1 FROM book_notes WHERE wiki = ? LIMIT 1').get(wikiId);
                if (hasExistingNotes) {
                    db.prepare('SELECT id, place FROM book_notes WHERE wiki = ? ORDER BY place, id').all(wikiId)
                        .forEach(n => noteIdMap.set(`${i}:${n.place}`, n.id));
                    return;
                }
                let place = 0;
                (doc.notes || []).forEach((n, j) => {
                    if (!n || n.exercise) return;
                    const articleId = findArticle(doc.id, wikiId, n.wikiArticle);
                    const id = Number(insNote.run(wikiId, place++, n.title || '', n.kind || null, n.text || '', n.quote || '', sectionOf(n.pos, n.source), charOf(n.pos), articleId).lastInsertRowid);
                    noteIdMap.set(`${i}:${j}`, id);
                    counts.concepts += 1;
                });
                for (const l of doc.links || []) {
                    const a = noteIdMap.get(`${i}:${l?.from}`), b = noteIdMap.get(`${i}:${l?.to}`);
                    if (a && b && a !== b) counts.localLinks += insTie.run(a, b, l.relation || '', l.why || null).changes;
                }
                (doc.themes || []).forEach((th, idx) => {
                    if (!th?.title) return;
                    insThemeNote.run(wikiId, idx, th.title, th.summary || th.text || '', th.quote || '', sectionOf(th.pos, th.source), charOf(th.pos));
                });
                (doc.topics || []).forEach((tp, idx) => {
                    if (!tp?.title) return;
                    insTopicNote.run(wikiId, idx, tp.title, tp.wikiArticle || null, sectionOf(tp.pos, tp.source), charOf(tp.pos));
                });
            });

            // Map duplicate book note references to their primary copy's note IDs.
            docs.forEach((doc, i) => {
                if (!doc?.duplicateOf || !bookIdByIdx.has(i)) return;
                const origIdx = docs.findIndex(d => d?.id === doc.duplicateOf);
                if (origIdx < 0) return;
                (doc.notes || []).forEach((_, j) => {
                    const id = noteIdMap.get(`${origIdx}:${j}`);
                    if (id) noteIdMap.set(`${i}:${j}`, id);
                });
            });

            const resolveSide = side => {
                if (!side || !bookIdByIdx.has(side.book)) return null;
                const bid = bookIdByIdx.get(side.book);
                const doc = docByIdx.get(side.book);
                if (side.note != null && noteIdMap.has(`${side.book}:${side.note}`)) {
                    // For duplicate copies, keep the owning primary book ID paired with the shared note ID.
                    const owner = doc?.duplicateOf && has(doc.duplicateOf) ? doc.duplicateOf : bid;
                    return { book: owner, note: noteIdMap.get(`${side.book}:${side.note}`), article: null };
                }
                if (side.wikiTitle || side.wikiEntryId) {
                    const title = side.wikiTitle || doc?.wikiEntries?.find(w => w.id === side.wikiEntryId)?.title;
                    const article = findArticle(bid, null, title);
                    return { book: bid, note: null, article };
                }
                return { book: bid, note: null, article: null };
            };

            const insGroup = db.prepare('INSERT INTO map_groups (position, title) VALUES (?, ?)');
            const insGroupBook = db.prepare('INSERT OR IGNORE INTO map_group_books (grp, book) VALUES (?, ?)');
            (graph?.groups || []).forEach((g, pos) => {
                const members = [...new Set((g.books || []).map(idx => bookIdByIdx.get(idx)).filter(Boolean))];
                if (!members.length) return;
                const gid = Number(insGroup.run(pos, g.title || '').lastInsertRowid);
                for (const bid of members) insGroupBook.run(gid, bid);
                counts.groups += 1;
            });

            const insSec = db.prepare('INSERT INTO map_sections (position, title) VALUES (?, ?)');
            const insSecBook = db.prepare('INSERT OR IGNORE INTO map_section_books (section, book) VALUES (?, ?)');
            (graph?.maps || []).forEach((m, pos) => {
                const members = [...new Set((m.books || []).map(idx => bookIdByIdx.get(idx)).filter(Boolean))];
                if (!members.length) return;
                const sid = Number(insSec.run(pos, m.title || '').lastInsertRowid);
                for (const bid of members) insSecBook.run(sid, bid);
                counts.sections += 1;
            });

            const insSer = db.prepare('INSERT INTO map_series (position, name) VALUES (?, ?)');
            const insSerBook = db.prepare('INSERT OR IGNORE INTO map_series_books (series, book, position) VALUES (?, ?, ?)');
            (graph?.series || []).forEach((s, pos) => {
                const members = (s.books || []).map((m, j) => ({ bid: m.bookId && has(m.bookId) ? m.bookId : bookIdByIdx.get(m.book), order: m.order || j + 1 })).filter(m => m.bid);
                if (!members.length) return;
                const sid = Number(insSer.run(pos, s.name || '').lastInsertRowid);
                for (const m of members) insSerBook.run(sid, m.bid, m.order);
                counts.series += 1;
            });

            const insLink = db.prepare('INSERT INTO map_links (from_book, from_note, from_article, to_book, to_note, to_article, relation, why, edition_match) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
            for (const link of graph?.links || []) {
                const a = resolveSide(link.from), b = resolveSide(link.to);
                if (!a || !b || (a.book === b.book && a.note === b.note && a.article === b.article)) continue;
                insLink.run(a.book, a.note, a.article, b.book, b.note, b.article, link.relation || null, link.why || '', link.editionMatch ? 1 : 0);
                counts.links += 1;
            }

            const insTheme = db.prepare('INSERT INTO map_themes (position, title, summary) VALUES (?, ?, ?)');
            const insRef = db.prepare('INSERT INTO map_theme_refs (theme, position, book, note, article) VALUES (?, ?, ?, ?, ?)');
            (graph?.themes || []).forEach((th, pos) => {
                if (!th?.title) return;
                const tid = Number(insTheme.run(pos, th.title, th.summary || '').lastInsertRowid);
                (th.refs || []).forEach((ref, rPos) => {
                    const r = resolveSide(ref);
                    if (r) insRef.run(tid, rPos, r.book, r.note, r.article);
                });
                counts.themes += 1;
            });

            const insTg = db.prepare('INSERT INTO map_topic_groups (position, title, is_general) VALUES (?, ?, ?)');
            const insTi = db.prepare('INSERT INTO map_topic_items (grp, position, book, title, source, article) VALUES (?, ?, ?, ?, ?, ?)');
            (graph?.topicIndex || []).forEach((g, pos) => {
                if (!g?.title) return;
                const gid = Number(insTg.run(pos, g.title, g.isGeneral ? 1 : 0).lastInsertRowid);
                (g.items || []).forEach((it, iPos) => {
                    if (!it?.bookId || !has(it.bookId)) return;
                    const article = findArticle(it.bookId, null, it.wikiRef?.articleTitle || it.wikiArticle || it.title);
                    insTi.run(gid, iPos, it.bookId, it.title || '', it.source || null, article);
                    counts.topics += 1;
                });
            });

            const insEd = db.prepare('INSERT OR REPLACE INTO map_editions (book_a, book_b, same_work) VALUES (?, ?, ?)');
            for (const pair of graph?.editionPairs || []) {
                const [a, b] = (pair.books || []).slice().sort();
                if (a && b && a !== b && has(a) && has(b)) insEd.run(a, b, pair.sameWork ? 1 : 0);
            }

            map.saveState({
                language: lang,
                contextMode: state?.contextMode === 'auto-compact' ? 'auto-compact' : (graph?.contextMode === 'auto-compact' ? 'auto-compact' : 'stateless'),
                provider: graph?.provider || state?.provider || null,
                model: graph?.model ?? state?.model ?? null,
                status: state?.status === 'running' ? 'paused' : (graph ? 'ready' : (state?.status || 'idle')),
                message: state?.status === 'running' ? { key: 'server.mapRestarted' } : (state?.message || null),
                limited: Boolean(state?.limited),
                created: graph?.created || null,
                started: state?.started || null,
                calls: Number(state?.calls) || 0,
                progress: state?.progress || null,
                updateStats: graph?.updateStats || null
            });
        }

        // Preserve version snapshots verbatim without mutating their JSON payloads.
        const versionRows = old.prepare('SELECT id, created, meta, graph FROM library_map_versions ORDER BY created DESC, id DESC').all();
        for (const row of versionRows) {
            map.saveVersion({ id: row.id, created: row.created, meta: row.meta, graph: row.graph });
            counts.versions += 1;
        }

        // Preserve cached reading notes and classification results from `library_notes`.
        const noteRows = old.prepare('SELECT book_id, digest, data FROM library_notes').all();
        const insKind = db.prepare('INSERT OR REPLACE INTO map_kinds (book, digest, kind) VALUES (?, ?, ?)');
        const insCache = db.prepare('INSERT OR REPLACE INTO map_cache (book, digest, data, reviewed_by) VALUES (?, ?, ?, ?)');
        for (const row of noteRows) {
            if (!has(row.book_id)) continue;
            const parsed = parse(row.data, undefined);
            if (parsed === 'fiction' || parsed === 'nonfiction' || parsed === 'unknown') {
                insKind.run(row.book_id, row.digest, parsed);
                counts.kinds += 1;
            } else {
                const payload = parsed && typeof parsed === 'object' && Object.hasOwn(parsed, 'data') ? parsed.data : parsed;
                const reviewedBy = parsed?._meta?.reviewedBy || null;
                insCache.run(row.book_id, row.digest, JSON.stringify(payload ?? row.data), reviewedBy);
                counts.cached += 1;
            }
        }
    });

    return counts;
}
