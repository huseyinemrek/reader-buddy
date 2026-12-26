// Orchestrates building or incrementally updating the library map from each book's single-read notes and wiki articles.
// Never re-reads book text itself: unread books are queued as `read` jobs before the `map` job runs.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { say } from '../../server/http.mjs';
import { ModelTrouble } from '../session.mjs';
import { normalizeLanguage } from './prompts.mjs';
import { seriesLimitFor } from './series.mjs';
import { synthesizeMap } from './synthesize.mjs';

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const langCodeOf = language => (/^en/iu.test(language) || language === 'English' ? 'en' : 'tr');

async function fileDigest(filePath, signal) {
    try {
        const st = await fs.stat(filePath);
        const hash = crypto.createHash('sha256');
        const bytes = await fs.readFile(filePath);
        signal?.throwIfAborted();
        hash.update(bytes);
        return { meta: `${st.size}:${Math.trunc(st.mtimeMs)}`, sha256: hash.digest('hex') };
    } catch {
        signal?.throwIfAborted();
        return { meta: null, sha256: null };
    }
}

function wikiSigOf(wiki, articles, notes) {
    if (!wiki) return 'none';
    return sha(JSON.stringify([wiki.id, wiki.kind, wiki.read_to ?? null, articles.length, notes.length, articles.map(a => a.title), notes.map(n => [n.title, n.text.length])]));
}

/** Validates user-supplied scopes against the library books (supports any non-empty subset). Returns normalized target records. */
export function planTargets(store, scopes) {
    const library = store.books();
    if (!library.length) throw Object.assign(new Error('noBooksYet'), { status: 400, key: 'server.noBooksYet' });
    const libById = new Map(library.map(b => [b.id, b]));
    const byId = new Map();
    if (scopes !== undefined) {
        if (!Array.isArray(scopes) || !scopes.length) throw Object.assign(new Error('oneBook'), { status: 400, key: 'server.oneBook' });
        for (const s of scopes) {
            if (!['fiction', 'nonfiction', 'unknown'].includes(s?.kind) || byId.has(s.id)) throw Object.assign(new Error('badType'), { status: 400, key: 'server.badType' });
            if (!libById.has(s.id)) throw Object.assign(new Error('libraryChanged'), { status: 409, key: 'server.libraryChanged' });
            byId.set(s.id, s);
        }
    }
    const chosen = scopes !== undefined ? library.filter(book => byId.has(book.id)) : library;
    return chosen.map(book => {
        const scope = byId.get(book.id);
        const kind = scope?.kind || null;
        const course = kind === 'nonfiction' && typeof scope?.course === 'string' ? scope.course.replace(/\s+/gu, ' ').trim().slice(0, 80) : '';
        return { book, id: book.id, title: book.title, format: book.format, pdf: book.format === 'pdf', ...(kind ? { kind } : {}), ...(course ? { course } : {}) };
    });
}

export function buildVersionMeta(graph, state = {}) {
    const docs = graph?.documents || [];
    return {
        provider: graph?.provider || state.provider || null,
        model: graph?.model ?? state.model ?? null,
        language: normalizeLanguage(graph?.language || state.language),
        contextMode: graph?.contextMode || state.contextMode || 'stateless',
        bookCount: docs.length,
        conceptCount: docs.reduce((sum, d) => sum + (d.duplicateOf ? 0 : (d.notes || []).length), 0),
        linkCount: (graph?.links || []).length
    };
}

/** Builds the library map using `book_notes`, `book_note_ties`, `book_themes`, `book_topics`, and `wiki_articles` already stored in SQLite. */
export async function buildLibraryMap({ store, map, wikis, texts, fileOf = b => b.file, scopes, language, contextMode = 'stateless', fullRebuild = false, run, told, signal, getOptions, contextWindow }) {
    const lang = normalizeLanguage(language), langCode = langCodeOf(lang);
    const targets = planTargets(store, scopes);
    const prevGraph = !fullRebuild ? map.loadGraph() : null;
    const prevById = new Map((prevGraph?.documents || []).map(d => [d.id, d]));

    const firstByHash = new Map(), duplicateOf = new Map(), hashes = new Map();
    for (const target of targets) {
        signal?.throwIfAborted();
        const fp = await fileDigest(fileOf(target.book), signal);
        hashes.set(target.id, fp);
        if (fp.sha256) {
            if (firstByHash.has(fp.sha256)) duplicateOf.set(target.id, firstByHash.get(fp.sha256));
            else firstByHash.set(fp.sha256, target.id);
        }
    }

    const contentChangedIds = new Set(), wikiChangedIds = new Set();
    let reusedBooks = 0, reviewedBooks = 0, wikiUpdatedBooks = 0;

    const documents = targets.map(target => {
        const wiki = wikis.of(target.id);
        const dup = duplicateOf.get(target.id) || null;
        const fp = hashes.get(target.id);
        const noteRows = wiki && !dup ? wikis.notes(wiki.id) : [];
        const artRows = wiki && !dup ? wikis.articles(wiki.id) : [];
        const prev = prevById.get(target.id);
        const kind = target.kind && target.kind !== 'unknown' ? target.kind : (wiki?.kind || prev?.kind || 'unknown');
        const notes = noteRows.map(n => ({ id: n.id, title: n.title, ...(n.kind ? { kind: n.kind } : {}), text: n.text, quote: n.quote, source: `${target.pdf ? 'P' : 'C'}${n.section + 1}`, pos: { pdf: target.pdf, section: n.section, sectionChar: n.char || 0, ...(target.pdf ? { page: n.section + 1 } : {}) }, ...(n.article ? { articleId: n.article } : {}) }));
        const wikiEntries = artRows.map((a, idx) => {
            const first = wikis.facts(a.id)[0];
            return { id: a.id, wikiId: wiki.id, bookId: target.id, bookTitle: target.title, articleIndex: idx, title: a.title, category: a.topic, excerpt: first?.text || '', quote: first?.quote || '', page: target.pdf && first ? first.section + 1 : null, pos: first ? { pdf: target.pdf, section: first.section, sectionChar: first.char || 0, ...(target.pdf ? { page: first.section + 1 } : {}) } : null };
        });
        const themes = wiki && !dup ? store.db.prepare('SELECT title, text, quote, section, char FROM book_themes WHERE wiki = ? ORDER BY place, id').all(wiki.id).map(th => ({ title: th.title, summary: th.text, quote: th.quote, source: `${target.pdf ? 'P' : 'C'}${th.section + 1}`, pos: { pdf: target.pdf, section: th.section, sectionChar: th.char || 0 } })) : [];
        const topics = wiki && !dup && kind === 'nonfiction' ? store.db.prepare('SELECT title, article, section, char FROM book_topics WHERE wiki = ? ORDER BY place, id').all(wiki.id).map(tp => ({ title: tp.title, ...(tp.article ? { wikiArticle: tp.article } : {}), source: `${target.pdf ? 'P' : 'C'}${tp.section + 1}`, pos: { pdf: target.pdf, section: tp.section, sectionChar: tp.char || 0 } })) : [];
        const wSig = wikiSigOf(wiki, artRows, noteRows);
        const cSig = sha(JSON.stringify([lang, target.id, target.title, kind, target.course || '', dup, fp.meta, fp.sha256, wSig]));

        if (prev && prev.contentSig === cSig) reusedBooks += 1;
        else if (prev && prev.wikiSig !== wSig) { wikiChangedIds.add(target.id); wikiUpdatedBooks += 1; }
        else { contentChangedIds.add(target.id); reviewedBooks += 1; }

        return {
            id: target.id, title: target.title, format: target.format, pdf: target.pdf, kind,
            ...(wiki ? { wikiDbId: wiki.id } : {}),
            ...(target.course ? { course: target.course } : (prev?.course ? { course: prev.course } : {})),
            ...(prev?.autoCourse ? { autoCourse: prev.autoCourse } : {}),
            ...(dup ? { duplicateOf: dup } : {}),
            reusedWiki: Boolean(wiki && !noteRows.length && artRows.length),
            parts: prev?.parts || (noteRows.length ? 1 : 0),
            processed: prev?.processed || 0, total: prev?.total || 0, read: prev?.read || 0,
            totalPages: prev?.totalPages || prev?.total || 1,
            blank: prev?.blank || [], reviewedBy: wiki?.model ? [wiki.model] : (prev?.reviewedBy || []),
            contentSig: cSig, wikiSig: wSig, fileMeta: fp.meta, fileSha256: fp.sha256, language: lang,
            notes, wikiEntries, themes, topics
        };
    });

    const opts = () => getOptions?.() || {};
    let calls = 0;
    const cachedRun = async (req, meta = {}) => {
        signal?.throwIfAborted();
        const key = sha(JSON.stringify(['map-v1', lang, meta.label || '', req.prompt]));
        const anchor = documents[0]?.id;
        const hit = anchor && !fullRebuild && !meta.file && map.getCache(anchor, key);
        if (hit?.data?.text) return hit.data.text;
        calls += 1;
        map.saveState({ status: 'running', calls, provider: opts().provider, model: opts().model, progress: { stage: { key: meta.label?.startsWith('series') ? 'server.stageSeries' : meta.label?.startsWith('edition') ? 'server.stageEditions' : 'server.stageAcross' }, completed: documents.length, total: documents.length } });
        told?.({ done: documents.length, total: documents.length, title: meta.label || '' });
        const text = await run(req);
        // Save the paid response BEFORE honoring cancellation so it is reused on resume.
        if (anchor && text) map.saveCache(anchor, key, { text }, opts().model || null);
        signal?.throwIfAborted();
        return text;
    };

    const loadSources = async doc => {
        const book = store.book(doc.id);
        if (!book) return [];
        const lines = await texts.lines(book);
        const sections = [];
        let id = doc.pdf ? 'P1' : 'C1', buf = [];
        for (const line of lines) {
            const head = /^=== (page|chapter) (\d+)/u.exec(line);
            if (head) {
                if (buf.length) sections.push({ id, text: buf.join(' ') });
                id = `${head[1] === 'page' ? 'P' : 'C'}${head[2]}`; buf = [];
            } else if (line.trim()) buf.push(line.trim());
        }
        if (buf.length) sections.push({ id, text: buf.join(' ') });
        return sections;
    };

    const addNote = async (doc, found) => {
        if (!doc.wikiDbId) return { title: found.title, text: found.text, source: found.source, quote: found.quote };
        const section = Math.max(0, Number(/^[PC](\d+)$/iu.exec(found.source)?.[1] || 1) - 1);
        const place = store.db.prepare('SELECT count(*) AS n FROM book_notes WHERE wiki = ?').get(doc.wikiDbId).n;
        const id = Number(store.db.prepare('INSERT INTO book_notes (wiki, place, title, kind, text, quote, section, char) VALUES (?, ?, ?, ?, ?, ?, ?, 0)').run(doc.wikiDbId, place, found.title, null, found.text, found.quote, section).lastInsertRowid);
        return { id, title: found.title, text: found.text, source: found.source, quote: found.quote, pos: { pdf: doc.pdf, section, sectionChar: 0 } };
    };

    map.saveState({ language: lang, contextMode: contextMode === 'auto-compact' ? 'auto-compact' : 'stateless', provider: opts().provider ?? null, model: opts().model ?? null, status: 'running', message: null, limited: false, started: Date.now(), calls: 0, progress: { stage: { key: 'server.stageAcross' }, completed: documents.length, total: documents.length } });

    try {
        const synth = await synthesizeMap({
            prevGraph, documents, contentChangedIds, wikiChangedIds, language: lang, langCode, loadSources, addNote,
            seriesLimit: seriesLimitFor(contextWindow),
            reportSeries: ({ part, parts }) => { told?.({ done: part - 1, total: parts }); map.saveState({ progress: { stage: { key: 'server.stageSeries' }, completed: part - 1, total: parts, part, parts } }); },
            run: cachedRun
        });

        // Replace links between duplicate copies with a single "same PDF twice" link.
        const links = [...synth.links];
        documents.forEach((doc, i) => {
            if (!doc.duplicateOf) return;
            const j = documents.findIndex(d => d.id === doc.duplicateOf);
            if (j < 0) return;
            for (let k = links.length - 1; k >= 0; k -= 1) {
                if ([links[k].from.book, links[k].to.book].includes(i) && [links[k].from.book, links[k].to.book].includes(j)) links.splice(k, 1);
            }
            links.push({ from: { book: j, bookId: documents[j].id }, to: { book: i, bookId: doc.id }, why: say(langCode, 'server.samePdfTwice') });
        });

        const curIds = new Set(documents.map(d => d.id));
        const removedBooks = (prevGraph?.documents || []).filter(d => !curIds.has(d.id)).length;
        const updateStats = { mode: synth.mode, reusedBooks, reviewedBooks, wikiUpdatedBooks, removedBooks, synthesisCalls: synth.synthesisCalls, ...(synth.seriesMissing?.length ? { seriesMissing: synth.seriesMissing.join(', ') } : {}) };
        const created = synth.mode === 'noop' && prevGraph?.created ? prevGraph.created : Math.max(Date.now(), (prevGraph?.created || 0) + 1);
        const graph = { ...synth, links, documents, language: lang, contextMode, provider: opts().provider ?? null, model: opts().model ?? null, created, updateStats };

        const counted = (key, count) => ({ key: `server.${key}`, params: { count } });
        let message = null;
        if (synth.mode === 'noop') message = { key: 'server.mapCurrent', params: { parts: counted('booksKept', reusedBooks) } };
        else if (synth.mode === 'prune') message = { key: 'server.mapPruned', params: { parts: counted('booksRemoved', removedBooks) } };
        else if (synth.mode === 'incremental') {
            const parts = [
                reusedBooks && say(langCode, 'server.booksKept', { count: reusedBooks }),
                reviewedBooks && say(langCode, 'server.booksReviewed', { count: reviewedBooks }),
                wikiUpdatedBooks && say(langCode, 'server.booksRewikied', { count: wikiUpdatedBooks }),
                removedBooks && say(langCode, 'server.booksRemoved', { count: removedBooks })
            ].filter(Boolean).join(', ');
            message = { key: 'server.mapIncremental', params: { parts, calls } };
        }
        if (synth.seriesMissing?.length) message = { key: 'server.seriesMissing', params: { before: message ? say(langCode, message.key, message.params) : '', series: synth.seriesMissing.join(', ') } };

        map.saveGraph(graph, { language: lang, contextMode, provider: opts().provider ?? null, model: opts().model ?? null, status: 'ready', message, limited: false, created, calls, progress: { stage: { key: 'server.stageReady' }, completed: documents.length, total: documents.length }, updateStats });
        const snap = map.loadGraph();
        if (snap && (synth.mode !== 'noop' || !map.listVersions().some(v => v.created === created))) {
            map.saveVersion({ created, meta: buildVersionMeta(snap, { provider: opts().provider, model: opts().model, language: lang, contextMode }), graph: snap });
        }
        told?.({ done: documents.length, total: documents.length });
        return { created, updateStats };
    } catch (error) {
        const stopped = signal?.aborted;
        const limited = !stopped && error instanceof ModelTrouble && error.reason === 'quota';
        map.saveState({
            status: stopped ? 'paused' : 'failed',
            limited,
            calls,
            message: stopped ? { key: 'server.mapStopped' } : (error.key ? { key: error.key, params: error.params } : { key: 'server.mapFailed' })
        });
        throw error;
    }
}
