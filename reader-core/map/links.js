// What the ties of a map node say: both ends with their book, place and words, the relation, and why they are tied.
import { t } from '../../frontend/src/i18n/index.js';
import { plain } from '../wiki/parts.js';
import { normalizeConceptKey } from './series.js';

export function placeLabel(doc, pos, source) {
    if (pos?.pdf && pos.page) return t('vault.pageShort', { page: pos.page });
    if (Number.isInteger(pos?.section)) return doc?.pdf ? t('vault.pageShort', { page: pos.section + 1 }) : t('vault.chapterLabel', { chapter: pos.section + 1 });
    return source || '';
}

/** The model's words for a reader: references like B3N5 become names. They count the whole library, so `fullGraph` is not the open map. */
export function explained(text, fullGraph) {
    const docs = fullGraph?.documents || [];
    return plain(String(text || '')).replace(/\bB(\d+)([NW])(\d+)\b/gu, (whole, book, kind, n) => {
        const doc = docs[Number(book)];
        const title = kind === 'N' ? doc?.notes?.[Number(n)]?.title : (fullGraph?.wikiEntries || []).find(w => w.bookId === doc?.id && w.articleIndex === Number(n))?.title;
        return title ? `“${title}”` : whole;
    });
}

/** The page of the book's wiki that is about a concept, or undefined: most concepts have none of their own. */
export function articleOf(doc, { articleId, title }, wikiEntries = []) {
    const own = wikiEntries.filter(w => w.bookId === doc?.id), key = normalizeConceptKey(title);
    return (own.find(w => articleId != null && w.id === articleId) || own.find(w => normalizeConceptKey(w.title) === key))?.title;
}

/** One end of a tie. `node` stands for it on the map: the book itself while the concepts are hidden. */
export function endOf(side, graph, { entries, resolveNodeId }) {
    const doc = graph.documents[side.book], note = doc?.notes?.[side.note], node = entries[resolveNodeId(side)], wiki = node?.wikiEntry;
    const title = note?.title || side.wikiTitle || wiki?.title || '', pos = note?.pos || side.pos || wiki?.pos;
    return { node, doc, bookIndex: side.book, title, pos, place: placeLabel(doc, pos, note?.source), text: plain(note?.text || wiki?.excerpt || ''), article: title && articleOf(doc, { articleId: note?.articleId, title }, graph.wikiEntries) };
}

const sideOf = ({ kind, bookIndex, noteIndex, wikiEntry, ownerBookIds, title }) => (kind === 'wiki'
    ? { book: [...ownerBookIds][0], wikiEntryId: wikiEntry.id, wikiTitle: title, pos: wikiEntry.pos }
    : { book: bookIndex, note: noteIndex });
const reached = ({ pos }) => [pos?.page ?? pos?.section ?? 0, pos?.sectionChar ?? 0];

/** Every tie of a node: `across` books in the order of the map, `local` ones in the order of the book. */
export function linksOf(entry, graph, mapData) {
    const { entries, resolveNodeId } = mapData, across = [], local = [], met = new Set();
    const holds = side => (entry.kind === 'book' ? side.book === entry.bookIndex : resolveNodeId(side) === entry.id);
    const add = (list, { from, to, relation, why }) => {
        const own = holds(from) ? from : holds(to) ? to : null;
        if (!own) return;
        const end = endOf(own === from ? to : from, graph, mapData);
        met.add(end.node?.id);
        list.push({ own: endOf(own, graph, mapData), end, relation, why });
    };
    for (const link of graph.links || []) add(across, link);
    if (entry.kind === 'book') return { across, local };
    for (const book of entry.ownerBookIds || []) {
        for (const link of graph.documents[book]?.links || []) {
            const from = { book, note: link.from }, to = { book, note: link.to };
            if (resolveNodeId(from) !== resolveNodeId(to)) add(local, { ...link, from, to });
        }
    }
    for (const [id, type] of entry.links) {
        const peer = entries[id];
        if (type !== 'shared' || met.has(id) || (peer?.kind !== 'note' && peer?.kind !== 'wiki')) continue;
        const end = endOf(sideOf(peer), graph, mapData);
        across.push({ own: null, end, relation: t('atlas.sharedConcept'), why: end.text || t('atlas.sharedConceptText') });
    }
    local.sort((a, b) => { const [x, i] = reached(a.end), [y, j] = reached(b.end); return x - y || i - j; });
    return { across, local };
}

/** Rows under the book they lead to, so its long name is written once. */
export function byBook(rows) {
    const books = new Map();
    for (const row of rows) books.set(row.end.bookIndex, [...(books.get(row.end.bookIndex) || []), row]);
    return [...books].map(([bookIndex, own]) => ({ bookIndex, doc: own[0].end.doc, rows: own }));
}

/** The line between two books stands for every tie between them; its phrase is that of one. */
export function othersBetween(link, graph) {
    const { from, to } = link;
    if (from.book === to.book) return [];
    return (graph.links || []).filter(other => other !== link && ((other.from.book === from.book && other.to.book === to.book) || (other.from.book === to.book && other.to.book === from.book)));
}
