// Pure spoiler filtering and series reading-position calculation for the library map.
// Shared between the browser Atlas UI and the server visual generator.

const FINISHED_FROM = 0.995;
const clamp01 = n => Math.max(0, Math.min(1, n));

/** Converts a book record (with optional `position` / `progress` / `finishedAt`) into a format-safe spoiler cutoff. */
export function normalizeBookCutoff(book, meta = {}) {
    if (!book) return { unread: true, wholeBookRatio: 0 };
    const pdf = meta.pdf ?? (book.format === 'pdf' || /\.pdf$/iu.test(book.fileName || ''));
    const totalPages = Number(meta.totalPages || book.totalPages || book.total || 0) || null;
    if (book.finishedAt) {
        return { pdf, unread: false, unlimited: true, wholeBookRatio: 1, ...(pdf ? { targetPage: totalPages || Infinity, totalPages } : {}) };
    }
    const loc = book.place || book.readerPosition?.locator || null;
    const rawProgress = Number(book.progress);
    const hasProgress = Number.isFinite(rawProgress) && rawProgress > 0;
    if (pdf) {
        let page = null;
        if (Number.isInteger(loc?.section) && loc.section >= 0) page = loc.section + 1;
        else if (hasProgress && totalPages) page = Math.max(1, Math.round((rawProgress / 100) * totalPages));
        if (!page && !hasProgress) return { pdf: true, unread: true, targetPage: 0, totalPages, wholeBookRatio: 0 };
        const safePage = Math.max(1, page || 1);
        return { pdf: true, unread: false, targetPage: safePage, totalPages, wholeBookRatio: totalPages ? clamp01(safePage / totalPages) : (hasProgress ? clamp01(rawProgress / 100) : null) };
    }
    const section = Number.isInteger(loc?.section) && loc.section >= 0 ? loc.section : null;
    const sectionChar = Number.isInteger(loc?.char) && loc.char >= 0 ? loc.char : null;
    const sectionRatio = Number.isFinite(loc?.ratio) ? clamp01(loc.ratio) : null;
    const wholeBookRatio = hasProgress ? clamp01(rawProgress / 100) : null;
    const unread = !hasProgress && (section == null || (section === 0 && (sectionChar ?? 0) === 0 && (sectionRatio ?? 0) <= 0.001));
    if (unread) return { pdf: false, unread: true, section: -1, sectionChar: 0, sectionRatio: 0, wholeBookRatio: 0 };
    return { pdf: false, unread: false, section, sectionChar, sectionRatio: sectionRatio ?? 1, wholeBookRatio };
}

/** Finds the active volume index and intra-volume cutoff for an ordered list of series volumes. */
export function seriesProgress(books) {
    const places = books.map(book => normalizeBookCutoff(book && { ...book, finishedAt: null }));
    const marked = books.findLastIndex(book => book?.finishedAt);
    let index = marked;
    if (marked < 0) index = Math.max(0, places.findLastIndex(place => !place.unread));
    else while (index + 1 < books.length && !places[index + 1].unread && (books[index + 1].positionUpdatedAt || books[index + 1].read || 0) > books[marked].finishedAt) {
        index += 1;
        if (!(places[index].wholeBookRatio >= FINISHED_FROM)) break;
    }
    return { index, cutoff: index === marked ? normalizeBookCutoff(books[index]) : places[index] || { unread: true, wholeBookRatio: 0 } };
}

function isPosVisible(pos, cutoff) {
    if (!cutoff || cutoff.unlimited) return true;
    if (!pos) return !cutoff.unread;
    if (cutoff.unread) return false;
    const { targetPage, refTotalPages, section, sectionChar, sectionRatio, wholeBookRatio } = cutoff;
    if (!pos.pdf && Number.isInteger(section) && Number.isInteger(pos.section)) {
        if (pos.section < section) return true;
        if (pos.section > section) return false;
        if (Number.isFinite(sectionChar) && Number.isFinite(pos.sectionChar)) return pos.sectionChar <= sectionChar;
        if (Number.isFinite(sectionRatio) && Number.isFinite(pos.sectionRatio)) return pos.sectionRatio <= sectionRatio + 1e-6;
        return true;
    }
    if (!pos.pdf && Number.isFinite(wholeBookRatio) && Number.isFinite(pos.ratio) && !Number.isFinite(targetPage)) {
        return pos.ratio <= wholeBookRatio + 1e-6;
    }
    if (!Number.isFinite(targetPage)) return true;
    if (pos.pdf && Number.isFinite(pos.page)) return pos.page <= targetPage;
    if (Number.isFinite(pos.ratio)) {
        const total = Number.isFinite(refTotalPages) && refTotalPages > 0 ? refTotalPages : (Number.isFinite(pos.totalPages) && pos.totalPages > 0 ? pos.totalPages : null);
        if (total) return targetPage >= total || Math.max(1, Math.ceil(pos.ratio * total)) <= targetPage;
    }
    return Number.isFinite(pos.page) ? pos.page <= targetPage : true;
}

function resolveNotePos(doc, note) {
    if (note?.pos) return note.pos;
    if (!note?.source) return null;
    const match = /^([PC])(\d+)$/iu.exec(String(note.source));
    if (!match) return null;
    const n = Number(match[2]);
    if (match[1].toUpperCase() === 'P') return { pdf: true, page: n, totalPages: doc?.total || null, ratio: doc?.total ? n / doc.total : null };
    return { pdf: false, section: Math.max(0, n - 1), ratio: doc?.total ? (n - 1) / Math.max(1, doc.total) : null };
}

/**
 * Filters notes, themes, and cross-book links against per-book spoiler cutoffs.
 * Nonfiction books are always exempt; links require BOTH endpoints visible so explanations never leak twists.
 */
export function filterMapForSpoilers(graph, cutoffsByBookId = {}) {
    if (!graph || !Array.isArray(graph.documents)) return { graph, hiddenNotes: 0, hiddenLinks: 0, hiddenThemes: 0 };
    const lookup = cutoffsByBookId instanceof Map ? id => cutoffsByBookId.get(id) : id => cutoffsByBookId?.[id];
    const isExempt = doc => doc.kind === 'nonfiction';
    let hiddenNotes = 0;
    const noteIndexMap = [];
    const visibleDocs = new Set();

    const documents = graph.documents.map((doc, docIdx) => {
        const exempt = isExempt(doc);
        const cutoff = exempt ? { unlimited: true } : (lookup(doc.id) || { unlimited: true });
        if (!cutoff.unread) visibleDocs.add(docIdx);
        const indexMap = new Map();
        const notes = [];
        for (const [oldIdx, note] of (doc.notes || []).entries()) {
            const pos = resolveNotePos(doc, note);
            if (exempt || isPosVisible(pos, cutoff)) {
                indexMap.set(oldIdx, notes.length);
                notes.push(pos && !note.pos ? { ...note, pos } : note);
            } else hiddenNotes += 1;
        }
        noteIndexMap.push(indexMap);
        const themes = (doc.themes || []).filter(th => exempt || isPosVisible(resolveNotePos(doc, th), cutoff));
        return { ...doc, notes, ...(doc.themes ? { themes } : {}), ...(cutoff.unread && !exempt ? { spoilerLocked: true } : {}) };
    });

    let hiddenLinks = 0;
    for (let i = 0; i < documents.length; i += 1) {
        const raw = graph.documents[i];
        if (!Array.isArray(raw?.links)) continue;
        const map = noteIndexMap[i];
        const kept = [];
        for (const link of raw.links) {
            const from = map.get(link?.from), to = map.get(link?.to);
            if (from != null && to != null && from !== to) kept.push({ ...link, from, to });
            else hiddenLinks += 1;
        }
        documents[i] = { ...documents[i], links: kept };
    }

    const remapRef = ref => {
        if (!ref || !Number.isInteger(ref.book)) return null;
        const doc = documents[ref.book];
        if (!doc) return null;
        const exempt = isExempt(doc);
        const cutoff = exempt ? { unlimited: true } : (lookup(doc.id) || { unlimited: true });
        if (!exempt && cutoff.unread) return null;
        if (ref.note != null) {
            const nextNote = noteIndexMap[ref.book]?.get(ref.note);
            return nextNote == null ? null : { ...ref, note: nextNote };
        }
        if (ref.pos && (!ref.pos.bookId || ref.pos.bookId === doc.id) && !exempt && !isPosVisible(ref.pos, cutoff)) return null;
        if (ref.page != null && doc.pdf && !exempt && !isPosVisible({ pdf: true, page: ref.page }, cutoff)) return null;
        return ref;
    };

    const links = [];
    for (const link of graph.links || []) {
        const from = remapRef(link.from), to = remapRef(link.to);
        if (from && to) links.push({ ...link, from, to });
        else hiddenLinks += 1;
    }

    let hiddenThemes = 0;
    const themes = [];
    const nameOf = ({ book, note, wikiTitle }) => documents[book]?.notes?.[note]?.title || wikiTitle || documents[book]?.title || '';
    for (const theme of graph.themes || []) {
        const steps = theme.refs || [];
        const refs = steps.map(remapRef).filter(Boolean);
        const books = [...new Set(refs.map(r => r.book))];
        // Hide a theme's title/summary until its last step is read so the title cannot spoil an ending.
        if (refs.length === steps.length && (theme.books || []).every(b => visibleDocs.has(b))) {
            themes.push({ ...theme, refs, books: books.length ? books : theme.books || [] });
        } else if (refs.length > 1) {
            const { summary: _, ...open } = theme;
            themes.push({ ...open, title: `${nameOf(refs[0])}…`, refs, books });
        } else hiddenThemes += 1;
    }

    return { graph: { ...graph, documents, links, ...(graph.themes ? { themes } : {}) }, hiddenNotes, hiddenLinks, hiddenThemes };
}
