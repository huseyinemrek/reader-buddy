// Same-work edition/translation alignment across books: verifies candidates, matches concepts in 40-item batches,
// and finds missing counterparts in the target book's text with verbatim quote verification.
import { fold } from '../../reader-core/fold.js';
import { taggedLines } from '../wiki/tagged.mjs';
import { editionComparePrompt, editionNotePrompt, editionSearchPrompt, MAP_SYSTEM } from './prompts.mjs';

const clean = value => String(value || '').replace(/\s+/gu, ' ').trim();
export const refKey = ref => {
    if (ref.articleId != null || ref.wikiEntryId != null) return `${ref.book}:W:${ref.articleId ?? ref.wikiEntryId}`;
    if (ref.noteId != null || ref.note != null) return `${ref.book}:N:${ref.noteId ?? ref.note}`;
    return `${ref.book}:B`;
};

function candidatesOf(documents, proposals, links, previous) {
    const out = new Map(), byId = new Map(documents.map((doc, i) => [doc.id, i]));
    const add = (a, b, cached = null) => {
        if (!documents[a]?.id || !documents[b]?.id || a === b) return;
        if (documents[a].duplicateOf || documents[b].duplicateOf) return;
        const books = [a, b].sort((x, y) => documents[x].id.localeCompare(documents[y].id));
        const key = `${books[0]}/${books[1]}`;
        if (!out.has(key)) out.set(key, { books, cached });
    };
    for (const pair of previous || []) {
        if (Array.isArray(pair?.books) && pair.books.length === 2) add(byId.get(pair.books[0]), byId.get(pair.books[1]), pair);
    }
    for (const pair of proposals || []) {
        if (Array.isArray(pair) && pair.length === 2 && pair.every(id => typeof id === 'string' && /^B\d+$/u.test(id))) {
            add(Number(pair[0].slice(1)), Number(pair[1].slice(1)));
        }
    }
    for (const link of links || []) {
        if (/\b(ceviri\w*|ayni eser\w*|ayni kitab\w*|translation\w*|same work)\b/u.test(fold(link.relation || ''))) {
            add(link.from?.book, link.to?.book);
        }
    }
    return [...out.values()];
}

function inventoryOf(doc, book, prefix, refs) {
    const items = [];
    const push = (ref, title, text, quote) => {
        if (!title || (!text && !quote)) return;
        const id = `${prefix}${items.length}`;
        refs.set(id, ref);
        items.push({ id, title, text: clean(text).slice(0, 500), quote: clean(quote).slice(0, 160) });
    };
    for (const [noteIdx, n] of (doc.notes || []).entries()) {
        push({ book, bookId: doc.id, note: noteIdx, ...(n.id ? { noteId: n.id } : {}) }, n.title, n.text, n.quote);
    }
    for (const w of doc.wikiEntries || []) {
        push({ book, bookId: doc.id, wikiId: w.wikiId, wikiEntryId: w.id, articleId: w.id, articleIndex: w.articleIndex, wikiTitle: w.title, page: w.page || null }, w.title, w.excerpt, w.quote);
    }
    return items;
}

function parseAlignment(answer, left, right) {
    let sameWork = null;
    const matches = [], unmatched = new Set();
    const leftIds = new Set(left.map(x => x.id)), rightIds = new Set(right.map(x => x.id));
    for (const { tag, text } of taggedLines(answer)) {
        if (tag === 'same') sameWork = /^(?:true|yes|1)$/iu.test(text);
        else if (tag === 'match') {
            const [from, to, why] = text.split(/\s*\|\s*/u);
            if (leftIds.has(from) && rightIds.has(to) && clean(why) && why.length <= 480) matches.push([from, to, clean(why)]);
        } else if (tag === 'unmatched') {
            for (const id of text.split(/\s*[;,]\s*/u).map(s => s.trim())) {
                if (leftIds.has(id) || rightIds.has(id)) unmatched.add(id);
            }
        }
    }
    if (sameWork === false) return { sameWork: false, matches: [] };
    if (sameWork !== true) return null;
    return { sameWork: true, matches, unmatched };
}

/** Finds up to 4 co-occurrence-ranked passages (+/- 450/550 chars) using linear indexOf search (immune to ReDoS). */
export function findPassages(sources, terms) {
    const queries = [...new Set(terms.map(t => fold(clean(t))).filter(Boolean))];
    if (!queries.length) return [];
    const hits = [];
    for (const { id, text, folded } of sources) {
        for (const query of queries) {
            for (let at = folded.indexOf(query); at >= 0; at = folded.indexOf(query, at + 200)) {
                const start = Math.max(0, at - 450), end = Math.min(text.length, at + 550);
                const win = folded.slice(start, end);
                const score = queries.filter(q => win.includes(q)).length;
                if (hits.length === 4 && score <= hits.at(-1).score) continue;
                const near = hits.findIndex(h => h.id === id && Math.abs(h.at - at) < 450);
                if (near >= 0 && hits[near].score >= score) continue;
                if (near >= 0) hits.splice(near, 1);
                hits.push({ id, at, score, text: text.slice(start, end) });
                hits.sort((a, b) => b.score - a.score);
                if (hits.length > 4) hits.pop();
            }
        }
    }
    return hits.map(({ id, text }) => ({ id, text }));
}

function parseSearches(answer) {
    const out = new Map();
    for (const { tag, text } of taggedLines(answer)) {
        if (tag !== 'search') continue;
        const [id, raw] = text.split(/\s*\|\s*/u);
        const terms = (raw || '').split(/\s*;\s*/u).map(s => clean(s)).filter(t => t && t.length <= 80).slice(0, 3);
        if (id && terms.length) out.set(id.trim(), terms);
    }
    return out;
}

function parseFoundNotes(answer, requests) {
    const byId = new Map(requests.map(r => [r.item.id, r]));
    const found = [];
    let active = null;
    for (const { tag, text } of taggedLines(answer)) {
        if (tag === 'note') {
            const [id, title, source, quote, why] = text.split(/\s*\|\s*/u);
            const req = byId.get(id?.trim());
            const q = clean(quote);
            const hit = req?.hits.find(h => h.id === source?.trim() && q.length >= 6 && q.length <= 120 && h.text.includes(q));
            if (req && hit && clean(title) && clean(why) && why.length <= 480) {
                active = { id: req.item.id, title: clean(title), source: hit.id, quote: q, why: clean(why), text: '' };
                found.push(active);
            } else active = null;
        } else if (tag === 'none' || tag === 'end') {
            active = null;
        } else if (!tag && active && !active.text) {
            active.text = clean(text);
        }
    }
    return found.filter(n => n.text);
}

async function comparePair(titles, left, right, run, language) {
    const batchSize = 40;
    const matches = [], seen = new Set();
    for (let i = 0; i < left.length; i += batchSize) {
        for (let j = 0; j < right.length; j += batchSize) {
            const a = left.slice(i, i + batchSize), b = right.slice(j, j + batchSize);
            const isFollowup = Boolean(i || j);
            let result = null;
            for (let attempt = 0; attempt < 2 && !result; attempt += 1) {
                const raw = await run({ system: MAP_SYSTEM, prompt: editionComparePrompt({ titles, left: a, right: b, isFollowup, language }) }, { label: 'editions' });
                result = parseAlignment(raw, a, b);
            }
            if (!result) continue;
            if (!result.sameWork) {
                if (!isFollowup) return { sameWork: false, matches: [] };
                continue;
            }
            for (const [from, to, why] of result.matches) {
                const key = `${from}/${to}`;
                if (!seen.has(key)) { seen.add(key); matches.push([from, to, why]); }
            }
        }
    }
    return { sameWork: true, matches };
}

async function completeMissing({ documents, a, b, left, right, refs, matches, run, loadSources, addNote, language }) {
    const covered = new Set(matches.flatMap(([from, to]) => [from, to]));
    for (const [bookIdx, opposite] of [[b, left], [a, right]]) {
        const doc = documents[bookIdx];
        const items = opposite.filter(item => !covered.has(item.id));
        if (!items.length || doc.reusedWiki || !loadSources) continue;
        const rawSources = await loadSources(doc);
        if (!rawSources?.length) continue;
        const sources = rawSources.map(s => ({ ...s, folded: fold(s.text) }));
        for (let i = 0; i < items.length; i += 10) {
            const batch = items.slice(i, i + 10);
            const searchRaw = await run({ system: MAP_SYSTEM, prompt: editionSearchPrompt({ target: doc.title, samples: (doc.notes || []).slice(0, 3).map(n => n.quote), items: batch }) }, { label: 'edition-search' });
            const termsById = parseSearches(searchRaw);
            const requests = batch.flatMap(item => {
                const hits = findPassages(sources, termsById.get(item.id) || []);
                return hits.length ? [{ item, hits }] : [];
            });
            if (!requests.length) continue;
            const noteRaw = await run({ system: MAP_SYSTEM, prompt: editionNotePrompt({ target: doc.title, requests, language }) }, { label: 'edition-notes' });
            for (const found of parseFoundNotes(noteRaw, requests)) {
                let noteIdx = (doc.notes || []).findIndex(n => n.source === found.source && n.quote === found.quote);
                let noteId = noteIdx >= 0 ? doc.notes[noteIdx].id : null;
                if (noteIdx < 0) {
                    const added = addNote ? await addNote(doc, found) : { title: found.title, text: found.text, source: found.source, quote: found.quote };
                    noteIdx = (doc.notes ||= []).push(added) - 1;
                    noteId = added.id ?? null;
                }
                const targetKey = `found:${found.id}`;
                refs.set(targetKey, { book: bookIdx, bookId: doc.id, note: noteIdx, ...(noteId ? { noteId } : {}) });
                matches.push([found.id, targetKey, found.why]);
            }
        }
    }
}

/** Aligns candidate same-work edition pairs and adds verified counterpart links. */
export async function alignEditions({ documents, graph, previous = [], changedIds = new Set(), loadSources = null, addNote = null, run, language = 'Türkçe' }) {
    const pairs = candidatesOf(documents, graph.editionPairs, graph.links, previous);
    if (!pairs.length) {
        graph.editionPairs = previous.filter(p => documents.some(d => d.id === p.books[0]) && documents.some(d => d.id === p.books[1]));
        return;
    }
    graph.editionPairs = [];
    const pairKey = (a, b) => [refKey(a), refKey(b)].sort().join('/');
    const relation = /^en/iu.test(language) || language === 'English' ? 'Counterpart in the same work' : 'Aynı eserde karşılığı';

    for (const { books: [a, b], cached } of pairs) {
        const pairIds = [documents[a].id, documents[b].id];
        if (cached && graph.mode !== 'full' && !cached.books.some(id => changedIds.has(id))) {
            graph.editionPairs.push(cached);
            continue;
        }
        const refs = new Map();
        const left = inventoryOf(documents[a], a, 'A', refs);
        const right = inventoryOf(documents[b], b, 'B', refs);
        if (!left.length || !right.length) {
            graph.editionPairs.push({ books: pairIds, sameWork: cached?.sameWork ?? false });
            continue;
        }
        const result = await comparePair([documents[a].title, documents[b].title], left, right, run, language);
        graph.editionPairs.push({ books: pairIds, sameWork: result.sameWork });
        if (result.sameWork && loadSources) {
            await completeMissing({ documents, a, b, left, right, refs, matches: result.matches, run, loadSources, addNote, language });
        }
        const inPair = l => (l.from.book === a && l.to.book === b) || (l.from.book === b && l.to.book === a);
        graph.links = (graph.links || []).filter(l => !l.editionMatch || !inPair(l));
        const known = new Set(graph.links.filter(inPair).map(l => pairKey(l.from, l.to)));
        for (const [source, target, why] of result.matches) {
            const from = refs.get(source), to = refs.get(target);
            if (!from || !to) continue;
            if ((from.articleId || from.wikiEntryId) && (from.articleId ?? from.wikiEntryId) === (to.articleId ?? to.wikiEntryId)) continue;
            const key = pairKey(from, to);
            if (known.has(key)) continue;
            known.add(key);
            graph.links.push({ from, to, editionMatch: true, relation, why: clean(why) });
        }
    }
}
