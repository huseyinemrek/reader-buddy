// Follows each series in reading order using existing book notes and wiki entries, linking details across volumes.
import { taggedLines } from '../wiki/tagged.mjs';
import { refKey } from './editions.mjs';
import { MAP_SYSTEM, SERIES_MORE_PROMPT, seriesPrompt } from './prompts.mjs';

const FALLBACK_LIMIT = 90_000;
const MAX_LIMIT = 200_000;
const MAX_LINKS = 240;
const MAX_THREADS = 40;
const MAX_OPEN = 80;
const clean = value => String(value || '').replace(/\s+/gu, ' ').trim();
const bounded = (value, max) => (typeof value === 'string' && value.trim() && value.length <= max ? clean(value) : null);

export const seriesLimitFor = contextWindow => Number.isFinite(contextWindow) && contextWindow > 0 ? Math.min(MAX_LIMIT, contextWindow) : FALLBACK_LIMIT;

const posOrder = pos => {
    if (!pos) return 1e9;
    return (pos.section ?? (pos.page ? pos.page - 1 : 0)) * 1e6 + (pos.sectionChar || 0) + (pos.ratio || 0) * 100;
};

function volumePassages(doc, bookIdx, at) {
    const items = [];
    for (const [noteIdx, n] of (doc.notes || []).entries()) {
        items.push({ id: `B${bookIdx}N${noteIdx}`, subject: n.title, text: n.text || n.quote, pos: n.pos, ref: { book: bookIdx, bookId: doc.id, note: noteIdx, ...(n.id ? { noteId: n.id } : {}) } });
    }
    for (const [i, w] of (doc.wikiEntries || []).entries()) {
        const said = clean(w.excerpt || w.quote || '');
        if (!said) continue;
        items.push({ id: `B${bookIdx}W${i}`, subject: w.title, text: said, pos: w.pos, ref: { book: bookIdx, bookId: doc.id, wikiId: w.wikiId, wikiEntryId: w.id, articleId: w.id, articleIndex: w.articleIndex, wikiTitle: w.title, page: w.page || null } });
    }
    for (const item of items) at.set(item.id, { ...item, book: bookIdx });
    return items.sort((a, b) => posOrder(a.pos) - posOrder(b.pos)).map(({ id, subject, text }) => [id, subject, clean(text)]);
}

function seriesParts(volumes, limit) {
    const parts = [];
    let part = [], size = 0;
    for (const { passages, ...vol } of volumes) {
        let open = null;
        for (const p of passages) {
            const len = p[0].length + p[1].length + p[2].length + 8;
            if (size && size + len > limit) { parts.push(part); part = []; size = 0; open = null; }
            if (!open) part.push(open = { ...vol, passages: [] });
            open.passages.push(p);
            size += len;
        }
    }
    if (part.length) parts.push(part);
    return parts;
}

function earlierPassages(read, open, at, limit) {
    const watched = new Map(open.map(({ id, watch }) => [id, watch]));
    let size = 0;
    return read.toReversed().map(id => {
        const { subject, text } = at.get(id);
        if (watched.has(id)) return [id, subject, clean(text), watched.get(id)];
        size += text.length;
        return size > limit ? [id, subject] : [id, subject, clean(text)];
    }).reverse();
}

function parseSeriesAnswer(answer) {
    const links = [], threads = [], open = [];
    let pendingLink = null, pendingThread = null;
    for (const { tag, text } of taggedLines(answer)) {
        if (tag === 'link') {
            pendingThread = null;
            const [from, to, thing, relation] = text.split(/\s*\|\s*/u);
            if (from && to && thing) { pendingLink = { from: from.trim(), to: to.trim(), thing: clean(thing), relation: clean(relation || ''), why: '' }; links.push(pendingLink); }
            else pendingLink = null;
        } else if (tag === 'thread') {
            pendingLink = null;
            const [head, rawRefs] = text.split(/\s*\|\s*/u);
            const refs = (rawRefs || '').split(/\s*[;,]\s*/u).map(s => s.trim()).filter(Boolean);
            const isExisting = /^T\d+$/u.test(head?.trim() || '');
            pendingThread = { ...(isExisting ? { id: head.trim() } : { title: clean(head || '') }), refs, summary: '' };
            threads.push(pendingThread);
        } else if (tag === 'open') {
            pendingLink = pendingThread = null;
            const [id, watch] = text.split(/\s*\|\s*/u);
            if (id && watch) open.push({ id: id.trim(), watch: clean(watch) });
        } else if (tag === 'end') {
            pendingLink = pendingThread = null;
        } else if (!tag && pendingLink && !pendingLink.why) {
            pendingLink.why = clean(text);
        } else if (!tag && pendingThread) {
            pendingThread.summary = clean(`${pendingThread.summary} ${text}`);
        }
    }
    return { links: links.filter(l => l.why), threads, open };
}

async function followOne({ series, documents, graph, noticed, run, limit, language, report }) {
    const order = new Map(series.books.map(m => [m.book, m.order]));
    const at = new Map();
    const volumes = series.books.map(({ book, order: vol }) => ({ volume: vol, title: documents[book].title, passages: volumePassages(documents[book], book, at) })).filter(v => v.passages.length);
    if (volumes.length < 2) return true;

    const sameWork = new Set((graph.editionPairs || []).filter(p => p.sameWork).map(p => [...p.books].sort().join('/')));
    const ids = new Map([...at].map(([id, { ref }]) => [refKey(ref), id]));
    const idOf = side => ids.get(refKey(side));
    const pairsOf = list => list.map(({ from, to }) => [idOf(from), idOf(to)]).filter(([a, b]) => a && b);
    const known = pairsOf(graph.links || []), hints = pairsOf(noticed);
    const themes = graph.themes || [];
    const threads = new Map(themes.flatMap((th, i) => (th.refs.every(idOf) ? [[`T${i}`, { theme: th, changed: false, title: th.title, summary: th.summary, refs: th.refs.map(idOf) }]] : [])));
    const links = new Map(), pairOf = (a, b) => [a, b].sort().join('/');
    for (const pair of known) links.set(pairOf(...pair), null);

    let open = [], complete = true;
    const read = [];
    const parts = seriesParts(volumes, limit);
    for (const [i, part] of parts.entries()) {
        report?.({ series: series.name, part: i + 1, parts: parts.length });
        const last = i === parts.length - 1;
        const talk = {};
        const passages = part.flatMap(v => v.passages), here = new Set(passages.map(([id]) => id)), seenBy = new Set([...read, ...here]);
        const payload = {
            series: series.name,
            passages,
            // A pair is asked about once: with the part that holds the later of its two passages.
            noticed: hints.filter(pair => pair.some(id => here.has(id)) && pair.every(id => seenBy.has(id)) && !links.has(pairOf(...pair))),
            ...(read.length ? { earlier: earlierPassages(read, open, at, limit) } : {}),
            known: known.concat([...links.values()].filter(Boolean).map(({ from, to }) => [from, to])),
            threads: [...threads].map(([id, { title, summary, refs }]) => ({ id, title, summary, refs }))
        };
        const firstRaw = await run({ system: MAP_SYSTEM, talk, prompt: seriesPrompt({ payload, last, language }) }, { label: `series-${series.name}-${i + 1}` });
        const first = parseSeriesAnswer(firstRaw);
        let extra = { links: [], threads: [], open: [] };
        if (first.links.length || first.threads.length) {
            const moreRaw = await run({ system: MAP_SYSTEM, talk, prompt: SERIES_MORE_PROMPT }, { label: `series-more-${series.name}-${i + 1}` }).catch(() => '');
            extra = parseSeriesAnswer(moreRaw);
        }
        read.push(...payload.passages.map(([id]) => id));
        const allLinks = [...first.links, ...extra.links].slice(0, MAX_LINKS);
        const allThreads = [...first.threads, ...extra.threads].slice(0, MAX_THREADS);
        const allOpen = [...first.open, ...extra.open];
        if (!allLinks.length && !allThreads.length && !/@end\b/iu.test(firstRaw)) { complete = false; continue; }

        for (const link of allLinks) {
            const from = at.get(link.from), to = at.get(link.to), why = bounded(link.why, 600);
            if (!from || !to || from.book === to.book || !why) continue;
            if (sameWork.has([documents[from.book].id, documents[to.book].id].sort().join('/'))) continue;
            const key = pairOf(from.id, to.id);
            if (!links.has(key)) links.set(key, { from: from.id, to: to.id, relation: bounded(link.relation, 100), why });
        }
        for (const [n, raw] of allThreads.entries()) {
            const refs = (raw.refs || []).filter(id => at.has(id));
            const title = bounded(raw.title, 100), summary = bounded(raw.summary, 420);
            const listed = raw.id && threads.get(raw.id);
            const before = listed || [...threads.values()].find(th => refs.length && (th.title === title || refs.filter(id => th.refs.includes(id)).length * 2 >= refs.length));
            if (before) {
                const added = refs.filter(id => !before.refs.includes(id));
                if (!added.length) continue;
                before.refs.push(...new Set(added));
                before.changed = true;
                if (listed && summary) before.summary = summary;
            } else if (title && summary && new Set(refs.map(id => at.get(id).book)).size > 1) {
                threads.set(`S${i}_${n}`, { changed: true, title, summary, refs: [...new Set(refs)] });
            }
        }
        const seen = new Set();
        open = last ? [] : [...open, ...allOpen].flatMap(it => {
            const watch = bounded(it?.watch, 300);
            if (!watch || !at.has(it?.id) || seen.has(it.id)) return [];
            seen.add(it.id);
            return [{ id: it.id, watch }];
        }).slice(-MAX_OPEN);
    }

    const placed = new Set((graph.links || []).map(l => pairOf(refKey(l.from), refKey(l.to))));
    for (const link of links.values()) {
        if (!link) continue;
        const from = at.get(link.from).ref, to = at.get(link.to).ref, key = pairOf(refKey(from), refKey(to));
        if (placed.has(key)) continue;
        placed.add(key);
        graph.links.push({ from, to, ...(link.relation ? { relation: link.relation } : {}), why: link.why });
    }
    const addedThreads = [];
    for (const { theme, changed, title, summary, refs } of threads.values()) {
        if (!changed) continue;
        const steps = refs.map(id => ({ side: at.get(id).ref, pos: at.get(id).pos })).sort((a, b) => order.get(a.side.book) - order.get(b.side.book) || posOrder(a.pos) - posOrder(b.pos));
        const sides = [...new Map(steps.map(({ side }) => [refKey(side), side])).values()];
        const next = { ...theme, title, summary, refs: sides, books: [...new Set(sides.map(s => s.book))] };
        if (theme) themes[themes.indexOf(theme)] = next;
        else addedThreads.push(next);
    }
    if (themes.length || addedThreads.length) graph.themes = [...themes, ...addedThreads];
    return complete;
}

/** `noticed`: ties between volumes that turned up elsewhere, for this step to judge. */
export async function followSeries({ documents, graph, noticed = [], changedIds = new Set(), limit = FALLBACK_LIMIT, language = 'Türkçe', report, run }) {
    const missing = [];
    for (const series of graph.series || []) {
        const books = (series.books || []).filter(({ book }) => documents[book] && !documents[book].duplicateOf);
        if (books.length < 2 || (graph.mode !== 'full' && !books.some(({ book }) => changedIds.has(documents[book].id)))) continue;
        if (!await followOne({ series: { ...series, books }, documents, graph, noticed, run, limit, language, report })) missing.push(series.name);
    }
    return missing;
}
