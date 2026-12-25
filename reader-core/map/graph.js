// Graph model builder: node/edge entries, context map partitioning, cross-map jumps, and story-arc swimlanes.
import { t } from '../../frontend/src/i18n/index.js';
import { groupLibrarySeries, isStructuralHeading, normalizeConceptKey } from './series.js';
import { pairKey } from './ties.js';

// Single shared mineral/celestial palette for clusters, books, themes, and metro lanes.
const CLUSTER_COLORS = ['#A78BFA', '#60A5FA', '#34D399', '#F59E0B', '#F472B6', '#38BDF8', '#FB923C', '#C084FC', '#86EFAC'];
export const clusterColor = id => CLUSTER_COLORS[Math.abs(id || 0) % CLUSTER_COLORS.length];

export function buildMapEntries({ documents = [], groups = [], links = [], themes = [], series = [], editionPairs = [], wikiEntries = [], includeEntries = true }) {
    const docIdxById = new Map(documents.map((doc, i) => [doc.id, i]));
    const mapGroups = groups.length ? groups.map(g => ({ title: g.title, books: [...g.books] })) : [{ title: t('wikiView.books'), books: documents.map((_, i) => i) }];

    const orderByIdx = new Map();
    for (const ser of groupLibrarySeries(documents, series)) {
        (ser.books || []).forEach((m, idx) => {
            const di = docIdxById.get(m.bookId);
            if (di != null && !orderByIdx.has(di)) orderByIdx.set(di, { order: m.order || idx + 1, seriesName: ser.name });
        });
    }

    const entries = documents.map((doc, id) => {
        const ord = orderByIdx.get(id);
        const dupTitle = doc.pdf && documents.some(other => other !== doc && other.title === doc.title);
        return {
            id, kind: 'book', editions: new Set(), bookIndex: id,
            ...(ord ? { order: ord.order, seriesName: ord.seriesName } : {}),
            title: dupTitle ? `${doc.title} (${doc.total} s.)` : doc.title,
            category: Math.max(0, mapGroups.findIndex(g => g.books.includes(id))),
            links: new Map(),
            keywords: (doc.notes || []).map(n => n.title).join(' ')
        };
    });

    for (const pair of editionPairs) {
        if (!pair?.sameWork) continue;
        const [a, b] = (pair.books || []).map(id => docIdxById.get(id));
        if (a != null && b != null && a !== b) { entries[a].editions.add(b); entries[b].editions.add(a); }
    }

    const wikiNodeByKey = new Map(), wikiNodeById = new Map(), noteNodeByKey = new Map();
    const wikiKey = w => `${w.wikiId || ''}:${w.articleIndex ?? w.id ?? w.title}`;
    const hasConceptNotes = documents.some(doc => !doc.duplicateOf && (doc.notes || []).length > 0);
    let conceptNoteCount = 0;

    if (includeEntries) {
        const byBookTitle = new Map();
        const visibleWikis = wikiEntries.filter(w => (w.bookIds || [w.bookId]).some(bid => docIdxById.has(bid)));
        if (visibleWikis.length) {
            const wikiCat = mapGroups.length;
            mapGroups.push({ title: t('atlas.wikiEntries'), books: [] });
            for (const w of visibleWikis) {
                const nodeId = entries.length, owners = new Set(), related = new Set();
                const node = { id: nodeId, kind: 'wiki', wikiEntry: w, title: w.title, tooltip: w.bookTitle ? `${w.title} (${w.bookTitle})` : w.title, category: wikiCat, links: new Map(), ownerBookIds: owners, relatedBookIds: related, keywords: [w.bookTitle, w.category, w.excerpt].filter(Boolean).join(' ') };
                entries.push(node);
                wikiNodeByKey.set(wikiKey(w), nodeId);
                if (w.id != null) wikiNodeById.set(w.id, nodeId);
                const tk = normalizeConceptKey(w.title);
                for (const bid of w.bookIds || [w.bookId]) {
                    const di = docIdxById.get(bid);
                    if (di == null) continue;
                    owners.add(di); related.add(di);
                    node.links.set(di, 'in'); entries[di].links.set(nodeId, 'out');
                    if (tk) byBookTitle.set(`${di}:${tk}`, nodeId);
                }
            }
        }
        documents.forEach((doc, di) => {
            if (doc.duplicateOf) return;
            (doc.notes || []).forEach((note, ni) => {
                if (!note?.title) return;
                const tk = normalizeConceptKey(note.title), dedup = tk ? `${di}:${tk}` : '';
                if (dedup && byBookTitle.has(dedup)) {
                    const existingId = byBookTitle.get(dedup);
                    noteNodeByKey.set(`${di}:${ni}`, existingId);
                    if (note.text) entries[existingId].keywords = `${entries[existingId].keywords} ${note.text} ${note.quote || ''}`;
                    return;
                }
                const nodeId = entries.length;
                const node = { id: nodeId, kind: 'note', bookIndex: di, noteIndex: ni, doc, note, title: note.title, tooltip: `${note.title} (${doc.title})`, category: entries[di].category, links: new Map(), ownerBookIds: new Set([di]), relatedBookIds: new Set([di]), keywords: [doc.title, note.text, note.quote].filter(Boolean).join(' ') };
                entries.push(node);
                conceptNoteCount += 1;
                node.links.set(di, 'in'); entries[di].links.set(nodeId, 'out');
                noteNodeByKey.set(`${di}:${ni}`, nodeId);
                if (dedup) byBookTitle.set(dedup, nodeId);
            });
        });

        // Auto-link identical non-structural concept titles across distinct non-edition books.
        const byTitle = new Map();
        for (const entry of entries) {
            if (entry.kind !== 'note' && entry.kind !== 'wiki') continue;
            const k = normalizeConceptKey(entry.title);
            if (k.length < 3 || isStructuralHeading(entry.title)) continue;
            if (!byTitle.has(k)) byTitle.set(k, []);
            byTitle.get(k).push(entry);
        }
        for (const group of byTitle.values()) {
            for (let i = 0; i < group.length; i += 1) {
                for (let j = i + 1; j < group.length; j += 1) {
                    const a = group[i], b = group[j];
                    if ([...a.ownerBookIds].some(id => b.ownerBookIds.has(id))) continue;
                    if ([...a.ownerBookIds].some(x => [...b.ownerBookIds].some(y => entries[x].editions.has(y)))) continue;
                    if (!a.links.has(b.id)) a.links.set(b.id, 'shared');
                    if (!b.links.has(a.id)) b.links.set(a.id, 'shared');
                    for (const bid of b.ownerBookIds) a.relatedBookIds.add(bid);
                    for (const bid of a.ownerBookIds) b.relatedBookIds.add(bid);
                    for (const ba of a.ownerBookIds) for (const bb of b.ownerBookIds) {
                        if (ba !== bb && !entries[ba].links.has(bb)) { entries[ba].links.set(bb, 'shared'); entries[bb].links.set(ba, 'shared'); }
                    }
                }
            }
        }
    }

    const edgeMeta = new Map();
    const recordMeta = (a, b, meta) => {
        if (a == null || b == null || a === b) return;
        const key = pairKey(a, b), prev = edgeMeta.get(key);
        if (!prev || (!prev.relation && meta.relation)) {
            edgeMeta.set(key, { relation: String(meta.relation || prev?.relation || '').trim(), why: String(meta.why || prev?.why || '').trim(), scope: meta.scope || prev?.scope || 'cross', link: meta.link || prev?.link });
        }
    };

    if (includeEntries) {
        documents.forEach((doc, di) => {
            if (doc.duplicateOf) return;
            for (const l of doc.links || []) {
                const a = noteNodeByKey.get(`${di}:${l?.from}`), b = noteNodeByKey.get(`${di}:${l?.to}`);
                if (a == null || b == null || a === b) continue;
                if (!entries[a].links.has(b)) entries[a].links.set(b, 'local');
                if (!entries[b].links.has(a)) entries[b].links.set(a, 'local');
                recordMeta(a, b, { relation: l.relation, why: l.why, scope: 'local', link: { ...l, from: { book: di, note: l.from }, to: { book: di, note: l.to } } });
            }
        });
    }

    const resolveNodeId = side => {
        if (!side) return null;
        if (includeEntries) {
            if (side.wikiEntryId != null && wikiNodeById.has(side.wikiEntryId)) return wikiNodeById.get(side.wikiEntryId);
            if (side.wikiId != null && side.articleIndex != null && wikiNodeByKey.has(`${side.wikiId}:${side.articleIndex}`)) return wikiNodeByKey.get(`${side.wikiId}:${side.articleIndex}`);
            if (side.note != null && noteNodeByKey.has(`${side.book}:${side.note}`)) return noteNodeByKey.get(`${side.book}:${side.note}`);
        }
        return entries[side.book] ? side.book : null;
    };

    for (const link of links) {
        const a = resolveNodeId(link.from), b = resolveNodeId(link.to);
        if (a != null && b != null && a !== b) {
            const edition = Boolean(entries[link.from.book]?.editions.has(link.to.book) && entries[a].kind !== 'book' && entries[b].kind !== 'book');
            entries[a].links.set(b, edition ? 'edition' : 'out');
            entries[b].links.set(a, edition ? 'edition' : 'in');
            const meta = { relation: link.relation, why: link.why, link, scope: edition ? 'edition' : 'cross' };
            recordMeta(a, b, meta);
            if (entries[link.to.book] && a !== link.to.book) recordMeta(a, link.to.book, meta);
            if (entries[link.from.book] && b !== link.from.book) recordMeta(b, link.from.book, meta);
            if (entries[a].relatedBookIds) { entries[a].relatedBookIds.add(link.to.book); for (const bid of entries[b].ownerBookIds || []) entries[a].relatedBookIds.add(bid); }
            if (entries[b].relatedBookIds) { entries[b].relatedBookIds.add(link.from.book); for (const bid of entries[a].ownerBookIds || []) entries[b].relatedBookIds.add(bid); }
        }
        if (entries[link.from.book] && entries[link.to.book] && link.from.book !== link.to.book) {
            if (!entries[link.from.book].links.has(link.to.book)) entries[link.from.book].links.set(link.to.book, 'out');
            if (!entries[link.to.book].links.has(link.from.book)) entries[link.to.book].links.set(link.from.book, 'in');
            recordMeta(link.from.book, link.to.book, { relation: link.relation, why: link.why, link, scope: 'cross' });
        }
    }

    if (includeEntries && themes.length) {
        const themeCat = mapGroups.length;
        let added = 0;
        for (const theme of themes) {
            if (!theme?.title) continue;
            const nodeId = entries.length, related = new Set((theme.books || []).filter(idx => entries[idx]));
            const node = { id: nodeId, kind: 'theme', theme, title: theme.title, tooltip: `${theme.title} (${t('wikiMap.theme')})`, category: themeCat, links: new Map(), ownerBookIds: new Set(), relatedBookIds: related, keywords: `${theme.title} ${theme.summary || ''}` };
            let connected = 0;
            for (const ref of theme.refs || []) {
                const target = resolveNodeId(ref);
                if (target != null && target !== nodeId && entries[target]) { node.links.set(target, 'out'); entries[target].links.set(nodeId, 'in'); connected += 1; }
                if (Number.isInteger(ref?.book) && entries[ref.book]) related.add(ref.book);
            }
            for (const bi of related) if (!node.links.has(bi)) { node.links.set(bi, 'out'); entries[bi].links.set(nodeId, 'in'); connected += 1; }
            if (connected) { entries.push(node); added += 1; }
        }
        if (added) mapGroups.push({ title: t('wiki.overarchingThemes'), books: [] });
    }

    return { entries, mapGroups, edgeMeta, docIndexByBookId: docIdxById, hasConceptNotes, conceptNoteCount, resolveNodeId };
}

/** Splits the library into authored domain maps (if 2+) or connected components so unrelated domains stay readable. */
export function computeContextMaps({ documents = [], groups = [], links = [], themes = [], series = [], editionPairs = [], maps = [] } = {}) {
    const n = documents.length;
    if (!n) return [];
    const docIdxById = new Map(documents.map((d, i) => [d.id, i]));
    const detectedSeries = groupLibrarySeries(documents, series);

    const authored = (maps || []).map(m => {
        const title = String(m?.title || '').trim();
        const bookIndices = [...new Set((m?.books || []).filter(i => Number.isInteger(i) && i >= 0 && i < n))].sort((a, b) => a - b);
        return title && bookIndices.length ? { title, bookIndices } : null;
    }).filter(Boolean);
    const originalAuthored = authored.length;
    for (const { name, books } of originalAuthored ? detectedSeries : []) {
        const vols = books.map(({ bookId }) => docIdxById.get(bookId)).filter(i => i != null).sort((a, b) => a - b);
        if (vols.length < 2 || authored.some(m => vols.every(i => m.bookIndices.includes(i)))) continue;
        const parts = authored.filter(m => m.bookIndices.every(i => vols.includes(i)));
        const at = parts.length ? authored.indexOf(parts[0]) : authored.length;
        authored[at] = { title: parts.length === 1 ? parts[0].title : name, bookIndices: vols };
        for (const p of parts.slice(1)) authored.splice(authored.indexOf(p), 1);
    }
    if (authored.length >= 2 || (originalAuthored >= 1 && authored.length === 1 && authored[0].bookIndices.length === n)) {
        const covered = new Set(authored.flatMap(m => m.bookIndices));
        const out = authored.map((m, i) => ({ id: `map-${i}`, title: m.title, bookIndices: m.bookIndices, isolated: false, authored: true }));
        const rest = Array.from({ length: n }, (_, i) => i).filter(i => !covered.has(i));
        if (rest.length) out.push({ id: 'isolated', title: rest.length === 1 ? String(documents[rest[0]]?.title || t('atlas.looseBook')).slice(0, 32) : t('atlas.looseBooks'), bookIndices: rest, isolated: true });
        return out;
    }

    const adj = Array.from({ length: n }, () => new Set());
    const connect = (a, b) => { if (Number.isInteger(a) && Number.isInteger(b) && a !== b && a >= 0 && a < n && b >= 0 && b < n) { adj[a].add(b); adj[b].add(a); } };
    for (const l of links) connect(l?.from?.book, l?.to?.book);
    for (const th of themes) { const b = [...new Set([...(th?.books || []), ...(th?.refs || []).map(r => r?.book).filter(Number.isInteger)])]; for (let i = 1; i < b.length; i += 1) connect(b[0], b[i]); }
    for (const p of editionPairs) if (p?.sameWork) { const idx = (p.books || []).map(id => docIdxById.get(id)).filter(i => i != null); for (let i = 1; i < idx.length; i += 1) connect(idx[0], idx[i]); }
    const seriesByIdx = new Map();
    for (const s of detectedSeries) { const idx = (s.books || []).map(m => docIdxById.get(m.bookId)).filter(i => i != null); idx.forEach(i => seriesByIdx.set(i, s.name)); for (let i = 1; i < idx.length; i += 1) connect(idx[0], idx[i]); }
    const byConcept = new Map();
    documents.forEach((doc, i) => {
        if (doc.duplicateOf) return;
        for (const note of doc.notes || []) {
            const k = normalizeConceptKey(note?.title);
            if (k.length < 3 || isStructuralHeading(note?.title)) continue;
            if (!byConcept.has(k)) byConcept.set(k, new Set());
            byConcept.get(k).add(i);
        }
    });
    for (const set of byConcept.values()) if (set.size > 1) { const arr = [...set]; for (let i = 1; i < arr.length; i += 1) connect(arr[0], arr[i]); }

    const visited = new Uint8Array(n), components = [], isolated = [];
    for (let s = 0; s < n; s += 1) {
        if (visited[s]) continue;
        visited[s] = 1; const q = [s];
        for (let k = 0; k < q.length; k += 1) for (const nb of adj[q[k]]) if (!visited[nb]) { visited[nb] = 1; q.push(nb); }
        q.sort((a, b) => a - b);
        if (q.length >= 2) components.push(q); else isolated.push(q[0]);
    }
    const nameOf = idxs => {
        const set = new Set(idxs), need = Math.ceil(idxs.length * 0.6);
        const pick = pairs => [...pairs].sort((a, b) => b[1] - a[1])[0];
        const mapHit = pick((maps || []).filter(m => m?.title).map(m => [String(m.title).trim(), (m.books || []).filter(i => set.has(i)).length]));
        if (mapHit && mapHit[1] >= need) return mapHit[0];
        const serCount = new Map(); idxs.forEach(i => { const name = seriesByIdx.get(i); if (name) serCount.set(name, (serCount.get(name) || 0) + 1); });
        const serHit = pick(serCount); if (serHit && serHit[1] >= need) return serHit[0];
        const grpHit = pick((groups || []).filter(g => g?.title).map(g => [g.title, (g.books || []).filter(i => set.has(i)).length]));
        if (grpHit && grpHit[1] >= need) return grpHit[0];
        const first = String(documents[idxs[0]]?.title || t('atlas.map')).trim();
        return first.length > 34 ? `${first.slice(0, 33)}…` : first;
    };
    components.sort((a, b) => b.length - a.length || a[0] - b[0]);
    const out = components.map((bookIndices, i) => ({ id: `map-${i}`, title: nameOf(bookIndices), bookIndices, isolated: false }));
    if (isolated.length) out.push({ id: 'isolated', title: isolated.length === 1 ? String(documents[isolated[0]]?.title || t('atlas.looseBook')).slice(0, 32) : t('atlas.looseBooks'), bookIndices: isolated, isolated: true });
    return out;
}

export function sliceGraphToMap(graph, contextMap) {
    if (!graph || !contextMap || contextMap.bookIndices.length === (graph.documents || []).length) return graph;
    const oldDocs = graph.documents || [], indexMap = new Map(), documents = [], allowed = new Set();
    for (const oi of contextMap.bookIndices) {
        const doc = oldDocs[oi];
        if (!doc) continue;
        indexMap.set(oi, documents.length); documents.push(doc); allowed.add(doc.id);
    }
    const groups = (graph.groups || []).map(g => ({ title: g.title, books: (g.books || []).map(i => indexMap.get(i)).filter(i => i != null) })).filter(g => g.books.length);
    const remap = side => (side && indexMap.has(side.book) ? { ...side, book: indexMap.get(side.book), origBook: side.book } : null);
    const links = (graph.links || []).flatMap(l => { const from = remap(l.from), to = remap(l.to); return from && to ? [{ ...l, from, to }] : []; });
    const themes = (graph.themes || []).flatMap(th => { const books = (th.books || []).map(i => indexMap.get(i)).filter(i => i != null), refs = (th.refs || []).map(remap).filter(Boolean); return books.length || refs.length ? [{ ...th, books, refs }] : []; });
    const editionPairs = (graph.editionPairs || []).filter(p => Array.isArray(p.books) && p.books.every(id => allowed.has(id)));
    return { ...graph, documents, groups: groups.length ? groups : [{ title: contextMap.title || t('wikiView.books'), books: documents.map((_, i) => i) }], links, themes, editionPairs, wikiEntries: (graph.wikiEntries || []).filter(w => allowed.has(w.bookId)) };
}

export function computeCrossMapLinks(fullGraph, contextMaps = [], activeMapId = null) {
    if (!fullGraph || !activeMapId || activeMapId === 'all' || contextMaps.length < 2) return [];
    const active = contextMaps.find(m => m.id === activeMapId);
    if (!active) return [];
    const activeSet = new Set(active.bookIndices), docs = fullGraph.documents || [], jumps = [];
    for (const link of fullGraph.links || []) {
        const fromIn = activeSet.has(link?.from?.book), toIn = activeSet.has(link?.to?.book);
        if (fromIn === toIn) continue;
        const inSide = fromIn ? link.from : link.to, outSide = fromIn ? link.to : link.from;
        const inDoc = docs[inSide.book], outDoc = docs[outSide.book];
        if (!inDoc || !outDoc) continue;
        const targets = contextMaps.filter(m => m.id !== activeMapId && m.bookIndices.includes(outSide.book));
        const targetMap = targets.find(m => !m.isolated) || targets[0];
        if (!targetMap) continue;
        jumps.push({
            inBookId: inDoc.id, inNote: inSide.note ?? null, inWikiEntryId: inSide.wikiEntryId ?? null,
            outBookId: outDoc.id, outNote: outSide.note ?? null, outWikiEntryId: outSide.wikiEntryId ?? null,
            outWikiTitle: outSide.wikiTitle ?? null, outDocTitle: outDoc.title,
            outNoteObj: outSide.note != null ? outDoc.notes?.[outSide.note] || null : null,
            relation: link.relation || '', why: link.why || '', targetMap
        });
    }
    return jumps;
}

const STOPWORDS = new Set(['icin', 'gibi', 'olarak', 'daha', 'kadar', 'sonra', 'once', 'bunun', 'onun', 'olan', 'olur', 'oldu', 'oldugu', 'olmasi', 'edilen', 'etme', 'eden', 'yeni', 'eski', 'tum', 'buyuk', 'kucuk', 'ilk', 'son', 'diger', 'ayni', 'karsi', 'uzerine', 'hakkinda', 'arasinda', 'sirri', 'gercek', 'kitap', 'bolum', 'olay', 'hikaye', 'notu', 'plani', 'rolu', 'bagi', 'ornek', 'sekilde', 'kendi', 'butun', 'farkli', 'with', 'from', 'that', 'this', 'into', 'over', 'about', 'after', 'before', 'their', 'which', 'where', 'when', 'being', 'becomes', 'shows', 'example', 'first', 'second', 'third', 'later', 'book', 'chapter', 'story', 'secret', 'truth', 'true', 'real', 'part', 'plan', 'role']);
const ACTION_SUFFIX = /(?:masi|mesi|masinin|mesinin|lmasi|lmesi|lma|lme|ilis|ulus|ing)$/u;

function shortTitle(title, prefix = '') {
    let text = String(title || '').trim();
    if (prefix.length >= 3) {
        const esc = prefix.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
        text = text.replace(new RegExp(`^(?:${esc}\\s*(?:\\d+|\\b(?:book|vol\\.?|cilt|kitap)\\s*\\d+)?\\s*[-–—:·]*\\s*)+`, 'iu'), '')
            .replace(/^(?:and\s+the|and|the|ve|ile)\s+/iu, '');
    }
    text = text.replace(/^[-–—:·\s]+/u, '').trim() || String(title || '').trim();
    return text.length > 26 ? `${text.slice(0, 25).trimEnd()}…` : text;
}

function commonPrefix(titles) {
    if (titles.length < 2) return '';
    const words = titles.map(s => String(s || '').trim().split(/\s+/u)), shared = [];
    for (let i = 0; i < 4; i += 1) {
        const w = words[0][i];
        if (!w || /^\d+$/u.test(w)) break;
        if (words.filter(arr => arr[i]?.toLocaleLowerCase('tr') === w.toLocaleLowerCase('tr')).length >= Math.ceil(titles.length * 0.65)) shared.push(w);
        else break;
    }
    return shared.join(' ');
}

/** Builds horizontal story-arc swimlanes across books in reading order (authored themes first, IDF fallback second). */
export function buildStoryArcLanes({ entries = [], links = [], themes = [], resolveNodeId = null } = {}) {
    const unsorted = entries.filter(e => e?.kind === 'book'), series = new Map();
    for (const { id, category, seriesName, order } of unsorted) {
        if (!seriesName || !Number.isFinite(order)) continue;
        const cur = series.get(seriesName) || { category, id };
        series.set(seriesName, { category: Math.min(cur.category, category), id: Math.min(cur.id, id) });
    }
    const keyOf = b => {
        const own = Number.isFinite(b.order) && series.get(b.seriesName);
        return own ? [own.category, 0, own.id, b.order, b.id] : [b.category, 1, Number.isFinite(b.order) ? b.order : Infinity, 0, b.id];
    };
    const keys = new Map(unsorted.map(b => [b, keyOf(b)]));
    const books = unsorted.sort((a, b) => { const x = keys.get(a), y = keys.get(b), i = x.findIndex((v, k) => v !== y[k]); return i < 0 ? 0 : x[i] - y[i]; });
    const prefixes = new Map(books.map(({ category }) => [category, commonPrefix(books.filter(b => b.category === category).map(b => b.title))]));
    const columns = books.map((book, col) => ({ col, book, order: Number.isFinite(book.order) ? book.order : (series.size ? null : col + 1), shortTitle: shortTitle(book.title, prefixes.get(book.category)), fullTitle: book.title }));
    if (books.length < 2) return { columns, lanes: [], authored: false };

    const colByBook = new Map();
    for (const c of columns) { colByBook.set(c.book.bookIndex ?? c.book.id, c.col); colByBook.set(c.book.id, c.col); }
    const resolve = side => { const nid = side && resolveNodeId?.(side); return (nid != null && entries[nid]) || entries[side?.book] || null; };
    const colOf = (entry, fallback) => colByBook.get(fallback) ?? colByBook.get(entry?.bookIndex) ?? [...(entry?.ownerBookIds || [])].map(i => colByBook.get(i)).find(v => v != null) ?? colByBook.get(entry?.id) ?? -1;
    const linkMeta = new Map(), resolvedLinks = [];
    for (const link of links) {
        const a = resolve(link.from), b = resolve(link.to);
        if (!a || !b || a.id === b.id) continue;
        const fc = colOf(a, link.from?.book), tc = colOf(b, link.to?.book);
        if (fc < 0 || tc < 0 || fc === tc) continue;
        linkMeta.set(pairKey(a.id, b.id), link);
        resolvedLinks.push({ link, a, b, fc, tc });
    }
    const finalize = raw => {
        const seen = new Set(), out = [];
        for (const s of raw) if (s?.entry && s.col >= 0 && !seen.has(s.entry.id)) { seen.add(s.entry.id); out.push({ entry: s.entry, col: s.col, bookEntry: columns[s.col]?.book || null }); }
        out.sort((x, y) => x.col - y.col || x.entry.id - y.entry.id);
        for (let i = 1; i < out.length; i += 1) { const lk = linkMeta.get(pairKey(out[i - 1].entry.id, out[i].entry.id)); if (lk) { out[i].relation = lk.relation || ''; out[i].why = lk.why || ''; } }
        return out;
    };

    const authoredLanes = [], covered = new Set();
    for (const theme of themes) {
        if (!theme?.title) continue;
        const entry = entries.find(e => e.kind === 'theme' && e.theme === theme) || null;
        const stops = finalize((theme.refs || []).map(ref => { const e = resolve(ref); return e ? { entry: e, col: colOf(e, ref.book) } : null; }));
        const bookCount = new Set(stops.map(s => s.col)).size;
        if (bookCount < 2) continue;
        const ids = new Set(stops.map(s => s.entry.id));
        resolvedLinks.forEach((rl, i) => { if (ids.has(rl.a.id) && ids.has(rl.b.id)) covered.add(i); });
        authoredLanes.push({ id: `theme-${authoredLanes.length}`, title: theme.title, summary: theme.summary || '', entry, authored: true, stops, bookCount });
    }

    const uncovered = authoredLanes.length ? resolvedLinks.filter((_, i) => !covered.has(i)) : resolvedLinks;
    const autoLanes = [];
    if (uncovered.length) {
        const noise = new Set();
        columns.forEach(c => (c.fullTitle.toLocaleLowerCase('tr').match(/[\p{L}]{4,}/gu) || []).forEach(w => noise.add(w.slice(0, 6))));
        const threads = uncovered.map(rl => ({ stopMap: new Map([[rl.a.id, { entry: rl.a, col: rl.fc }], [rl.b.id, { entry: rl.b, col: rl.tc }]]), links: [rl.link], matched: new Set() }));
        for (let merged = true; merged;) {
            merged = false;
            outer: for (let i = 0; i < threads.length; i += 1) for (let j = i + 1; j < threads.length; j += 1) {
                if ([...threads[j].stopMap.keys()].some(id => threads[i].stopMap.has(id))) {
                    for (const [k, v] of threads[j].stopMap) threads[i].stopMap.set(k, v);
                    threads[i].links.push(...threads[j].links); threads.splice(j, 1); merged = true; break outer;
                }
            }
        }
        const surface = new Map();
        const stemsOf = threads.map(th => {
            const titleStems = new Set(), allStems = new Set();
            const collect = (text, fromTitle) => {
                for (const raw of text.match(/[\p{L}]{4,}/gu) || []) {
                    const low = raw.toLocaleLowerCase('tr').normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').replace(/ı/gu, 'i');
                    if (STOPWORDS.has(low) || ACTION_SUFFIX.test(low)) continue;
                    const stem = low.slice(0, 6);
                    if (noise.has(stem)) continue;
                    allStems.add(stem); if (fromTitle) titleStems.add(stem);
                    const prev = surface.get(stem);
                    if (!prev || (fromTitle && !prev.fromTitle) || (fromTitle === prev.fromTitle && raw.length < prev.word.length)) surface.set(stem, { word: raw, fromTitle });
                }
            };
            collect([...th.stopMap.values()].map(s => s.entry.title || '').join(' '), true);
            collect(th.links.map(l => l.why || '').join(' '), false);
            return { titleStems, allStems };
        });
        const df = new Map(); stemsOf.forEach(s => s.allStems.forEach(st => df.set(st, (df.get(st) || 0) + 1)));
        const maxDf = Math.max(3, Math.floor(threads.length * 0.36));
        const pool = threads.map((th, i) => ({ ...th, ...stemsOf[i] }));
        for (let changed = true; changed && pool.length > 1;) {
            changed = false; let best = null;
            for (let i = 0; i < pool.length; i += 1) for (let j = i + 1; j < pool.length; j += 1) {
                if (new Set([...pool[i].stopMap.keys(), ...pool[j].stopMap.keys()]).size > 6) continue;
                for (const st of pool[i].allStems) {
                    if (!pool[j].allStems.has(st)) continue;
                    const freq = df.get(st) || 99;
                    if (freq < 2 || freq > maxDf || !(pool[i].titleStems.has(st) || pool[j].titleStems.has(st))) continue;
                    const score = (pool[i].titleStems.has(st) && pool[j].titleStems.has(st) ? 0 : 10) + freq;
                    if (!best || score < best.score) best = { i, j, st, score };
                }
            }
            if (best) {
                const a = pool[best.i], b = pool[best.j];
                for (const [k, v] of b.stopMap) a.stopMap.set(k, v);
                a.links.push(...b.links); b.titleStems.forEach(s => a.titleStems.add(s)); b.allStems.forEach(s => a.allStems.add(s));
                a.matched.add(best.st); b.matched.forEach(s => a.matched.add(s)); pool.splice(best.j, 1); changed = true;
            }
        }
        for (const th of pool) {
            const stops = finalize([...th.stopMap.values()]), bookCount = new Set(stops.map(s => s.col)).size;
            if (bookCount < 2) continue;
            const title = th.matched.size
                ? [...th.matched].sort((a, b) => (df.get(a) || 9) - (df.get(b) || 9)).slice(0, 2).map(s => { const w = surface.get(s)?.word || s; return w.slice(0, 1).toLocaleUpperCase('tr') + w.slice(1); }).join(' · ')
                : (stops[0]?.entry?.title || th.links[0]?.relation || t('atlas.linkLane')).slice(0, 34);
            autoLanes.push({ id: `auto-${autoLanes.length}`, title, summary: th.links[0]?.why || '', entry: null, authored: false, stops, bookCount });
        }
    }

    const lanes = [...authoredLanes, ...autoLanes]
        .sort((a, b) => Number(b.authored) - Number(a.authored) || b.bookCount - a.bookCount || b.stops.length - a.stops.length || a.stops[0].col - b.stops[0].col)
        .map((lane, i) => ({ ...lane, colorIndex: i }));
    return { columns, lanes, authored: authoredLanes.length > 0 };
}
