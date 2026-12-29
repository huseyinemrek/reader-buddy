// Full and incremental cross-book synthesis using tagged answers: clusters, context maps, courses, series, themes, links, and topic index.
import { isStructuralHeading, normalizeConceptKey } from '../../reader-core/map/series.js';
import { say } from '../../server/http.mjs';
import { taggedLines } from '../wiki/tagged.mjs';
import { alignEditions, refKey } from './editions.mjs';
import { critiquePrompt, incrementalPrompt, MAP_SYSTEM, normalizeLanguage, synthesisPrompt } from './prompts.mjs';
import { followSeries } from './series.mjs';

const clean = value => String(value || '').replace(/\s+/gu, ' ').trim();
const resolveBook = id => (typeof id === 'string' && /^B\d+$/u.test(id.trim()) ? Number(id.trim().slice(1)) : -1);
const splitList = raw => String(raw || '').split(/\s*[;,]\s*/u).map(s => s.trim()).filter(Boolean);

/** Builds the nonfiction course-grouped topic index from `book_topics` (or concepts on legacy imports). */
function buildTopicIndex(documents, langCode = 'tr') {
    const courses = new Map(), generalBooks = [], generalItems = [], generalSeen = new Set();
    const generalTitle = say(langCode, 'atlas.generalTopics');

    for (const doc of documents || []) {
        if (!doc || doc.duplicateOf || doc.kind !== 'nonfiction') continue;
        const course = clean(doc.course || doc.autoCourse || '').slice(0, 80);
        const candidates = (Array.isArray(doc.topics) && doc.topics.length ? doc.topics : (doc.notes || []))
            .filter(item => item?.title && !isStructuralHeading(item.title));
        if (!candidates.length) continue;

        const articleByKey = new Map((doc.wikiEntries || []).map(w => [normalizeConceptKey(w.title), w]));
        const findArticleId = item => {
            if (item.articleId != null) return item.articleId;
            const byName = item.wikiArticle ? articleByKey.get(normalizeConceptKey(item.wikiArticle)) : null;
            return (byName || articleByKey.get(normalizeConceptKey(item.title)))?.id ?? null;
        };

        if (course) {
            const key = course.toLowerCase();
            if (!courses.has(key)) courses.set(key, { title: course, isGeneral: false, books: [], items: [], seen: new Set() });
            const grp = courses.get(key);
            if (!grp.books.includes(doc.id)) grp.books.push(doc.id);
            for (const item of candidates) {
                const title = clean(item.title), tk = normalizeConceptKey(title);
                if (!tk || grp.seen.has(tk)) continue;
                grp.seen.add(tk);
                grp.items.push({ title, bookId: doc.id, ...(item.source ? { source: item.source } : {}), articleId: findArticleId(item) });
            }
        } else {
            for (const item of candidates) {
                const title = clean(item.title), tk = `${doc.id}|${normalizeConceptKey(title)}`;
                if (!normalizeConceptKey(title) || generalSeen.has(tk)) continue;
                generalSeen.add(tk);
                if (!generalBooks.includes(doc.id)) generalBooks.push(doc.id);
                generalItems.push({ title, bookId: doc.id, ...(item.source ? { source: item.source } : {}), articleId: findArticleId(item) });
            }
        }
    }
    const out = [...courses.values()].map(({ seen: _, ...g }) => g).filter(g => g.items.length);
    if (generalItems.length) out.push({ title: generalTitle, isGeneral: true, books: generalBooks, items: generalItems });
    return out;
}

function buildInventory(documents) {
    const refs = new Map();
    const inventory = documents.map((doc, i) => {
        const noteConcepts = doc.duplicateOf ? [] : (doc.notes || []).map((n, j) => {
            const id = `B${i}N${j}`;
            refs.set(id, { book: i, bookId: doc.id, note: j, ...(n.id ? { noteId: n.id } : {}) });
            return { id, title: n.title, ...(n.kind ? { kind: n.kind } : {}), summary: n.text || n.quote };
        });
        const wikiConcepts = doc.duplicateOf ? [] : (doc.wikiEntries || []).slice(0, 64).map((w, j) => {
            const id = `B${i}W${j}`;
            refs.set(id, { book: i, bookId: doc.id, wikiId: w.wikiId, wikiEntryId: w.id, articleId: w.id, articleIndex: w.articleIndex, wikiTitle: w.title, page: w.page || null });
            return { id, title: w.title, kind: 'wiki', category: w.category, summary: w.excerpt || w.quote || w.title };
        });
        return {
            id: `B${i}`, title: doc.title, kind: doc.kind,
            ...(doc.kind === 'nonfiction' && doc.course ? { course: doc.course } : {}),
            ...(doc.kind === 'nonfiction' && !doc.course && doc.autoCourse ? { autoCourse: doc.autoCourse } : {}),
            concepts: [...noteConcepts, ...wikiConcepts],
            themes: (doc.themes || []).slice(0, 32).map(t => clean(t.title)).filter(Boolean),
            topics: doc.kind === 'nonfiction' ? (doc.topics || []).slice(0, 20).map(t => clean(t.title)).filter(Boolean) : []
        };
    });
    return { refs, inventory };
}

function parseSynthesis(answer) {
    const groups = [], assigns = [], courses = [], maps = [], series = [], themes = [], editions = [], links = [];
    let pendingLink = null, pendingTheme = null;
    for (const { tag, text } of taggedLines(answer)) {
        if (tag === 'group' || tag === 'course' || tag === 'map') {
            pendingLink = pendingTheme = null;
            const [title, books] = text.split(/\s*\|\s*/u);
            if (title) ({ group: groups, course: courses, map: maps })[tag].push({ title: clean(title), books: splitList(books) });
        } else if (tag === 'assign') {
            pendingLink = pendingTheme = null;
            const [book, group] = text.split(/\s*\|\s*/u);
            if (book && group) assigns.push({ book: book.trim(), group: clean(group) });
        } else if (tag === 'series') {
            pendingLink = pendingTheme = null;
            const [name, raw] = text.split(/\s*\|\s*/u);
            const books = splitList(raw).map((entry, idx) => {
                const [book, ord] = entry.split(':');
                const order = Number(ord);
                return { book: book.trim(), order: Number.isFinite(order) && order > 0 ? order : idx + 1 };
            });
            if (name && books.length >= 2) series.push({ name: clean(name), books });
        } else if (tag === 'edition') {
            pendingLink = pendingTheme = null;
            const [a, b] = text.split(/\s*\|\s*/u);
            if (a && b) editions.push([a.trim(), b.trim()]);
        } else if (tag === 'link') {
            pendingTheme = null;
            const [from, to, relation] = text.split(/\s*\|\s*/u);
            if (from && to) { pendingLink = { from: from.trim(), to: to.trim(), relation: clean(relation || ''), why: '' }; links.push(pendingLink); }
            else pendingLink = null;
        } else if (tag === 'theme') {
            pendingLink = null;
            const [title, refs] = text.split(/\s*\|\s*/u);
            if (title) { pendingTheme = { title: clean(title), refs: splitList(refs), summary: '' }; themes.push(pendingTheme); }
            else pendingTheme = null;
        } else if (tag === 'end') {
            pendingLink = pendingTheme = null;
        } else if (!tag && pendingLink && !pendingLink.why) {
            pendingLink.why = clean(text);
        } else if (!tag && pendingTheme) {
            pendingTheme.summary = clean(`${pendingTheme.summary} ${text}`);
        }
    }
    return { groups, assigns, courses, maps, series, themes: themes.filter(t => t.summary), editions, links: links.filter(l => l.why) };
}

/** What ties the volumes of one series is followed in reading order by followSeries; ties a model gives here all the same are `noticed` for it. */
function setApart(links, series) {
    const within = ({ from, to }) => (series || []).some(s => [from.book, to.book].every(idx => s.books.some(m => m.book === idx)));
    return { links: links.filter(l => !within(l)), noticed: links.filter(within) };
}
const linkPairKey = (a, b) => [refKey(a), refKey(b)].sort().join('/');

function acceptLinks(raw, refs, existing) {
    const seen = new Set(existing.map(l => linkPairKey(l.from, l.to)));
    const out = [];
    for (const l of raw || []) {
        const from = refs.get(l.from), to = refs.get(l.to);
        if (!from || !to || from.book === to.book || !clean(l.why)) continue;
        const key = linkPairKey(from, to);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ from, to, ...(clean(l.relation) ? { relation: clean(l.relation) } : {}), why: clean(l.why) });
    }
    return out;
}

function parseSeries(raw, documents) {
    const out = [], seen = new Set();
    for (const s of raw.slice(0, 12)) {
        const members = [], used = new Set();
        for (const m of s.books) {
            const idx = resolveBook(m.book);
            if (idx < 0 || idx >= documents.length || used.has(idx) || seen.has(idx)) continue;
            used.add(idx);
            members.push({ book: idx, bookId: documents[idx].id, order: m.order || members.length + 1 });
        }
        if (members.length >= 2) { members.sort((a, b) => a.order - b.order); members.forEach(m => seen.add(m.book)); out.push({ name: s.name, books: members }); }
    }
    return out;
}

function parseCourses(raw, documents) {
    const out = [], seen = new Set(), byTitle = new Map();
    for (const c of raw.slice(0, 64)) {
        const members = c.books.map(resolveBook).filter(i => i >= 0 && i < documents.length && !seen.has(i) && documents[i].kind === 'nonfiction');
        if (!members.length) continue;
        members.forEach(i => seen.add(i));
        const key = c.title.toLowerCase();
        if (byTitle.has(key)) byTitle.get(key).books.push(...members);
        else { const entry = { title: c.title, books: members }; byTitle.set(key, entry); out.push(entry); }
    }
    return out;
}

function parseThemes(raw, refs, series) {
    const order = new Map();
    for (const s of series) for (const m of s.books) order.set(m.book, m.order);
    const out = [], seen = new Set();
    for (const th of raw.slice(0, 40)) {
        const key = th.title.toLowerCase();
        if (seen.has(key)) continue;
        const resolved = [], seenRef = new Set();
        for (const id of th.refs) {
            const ref = refs.get(id);
            if (!ref) continue;
            const rk = refKey(ref);
            if (seenRef.has(rk)) continue;
            seenRef.add(rk);
            resolved.push(ref);
        }
        if (order.size) resolved.sort((a, b) => (order.get(a.book) ?? 9999) - (order.get(b.book) ?? 9999));
        const books = [...new Set(resolved.map(r => r.book))];
        if (books.length < 2) continue;
        seen.add(key);
        out.push({ title: th.title, summary: th.summary, refs: resolved, books });
    }
    return out;
}

function parseNamed(raw, documents) {
    const out = [];
    for (const m of raw.slice(0, 64)) {
        const books = [...new Set(m.books.map(resolveBook).filter(i => i >= 0 && i < documents.length))];
        if (books.length) out.push({ title: m.title, books });
    }
    return out;
}

function updateByName(prev, next) {
    const key = it => clean(it.title).toLowerCase();
    const incoming = new Map(next.map(it => [key(it), it]));
    const kept = prev.map(it => { const rep = incoming.get(key(it)); incoming.delete(key(it)); return rep || it; });
    return [...kept, ...incoming.values()];
}

function continueSeries(prev, next) {
    const out = prev.map(s => ({ ...s, books: [...s.books] }));
    for (const s of next) {
        const ids = new Set(s.books.map(m => m.book));
        const match = out.filter(item => item.books.some(m => ids.has(m.book)));
        if (!match.length) { out.push(s); continue; }
        const [first, ...rest] = match;
        first.books = [...s.books, ...match.flatMap(it => it.books).filter(m => !ids.has(m.book))].sort((a, b) => a.order - b.order);
        for (const it of rest) out.splice(out.indexOf(it), 1);
    }
    return out;
}

async function synthesizeFull(documents, run, language) {
    const { refs, inventory } = buildInventory(documents);
    let parsed = null;
    for (let attempt = 0; attempt < 2 && !parsed; attempt += 1) {
        const raw = await run({ system: MAP_SYSTEM, prompt: synthesisPrompt({ inventory, language }) }, { label: 'synthesis' });
        const cand = parseSynthesis(raw);
        const seen = new Set(), groups = [];
        for (const g of cand.groups.slice(0, 64)) {
            const books = g.books.map(resolveBook).filter(i => i >= 0 && i < documents.length && !seen.has(i));
            books.forEach(i => seen.add(i));
            if (books.length) groups.push({ title: g.title, books });
        }
        // If the model missed a book, fall back to a general group on the second attempt rather than throwing away a valid synthesis.
        if (seen.size < documents.length && attempt === 0) continue;
        if (seen.size < documents.length) {
            const missing = documents.map((_, i) => i).filter(i => !seen.has(i));
            if (groups.length) groups[0].books.push(...missing);
            else groups.push({ title: say(/^en/iu.test(language) ? 'en' : 'tr', 'atlas.all'), books: missing });
        }
        const series = parseSeries(cand.series, documents);
        parsed = {
            groups, series,
            ...setApart(acceptLinks(cand.links, refs, []), series),
            courses: parseCourses(cand.courses, documents),
            themes: parseThemes(cand.themes, refs, series),
            maps: parseNamed(cand.maps, documents),
            editionPairs: cand.editions
        };
    }
    const groupOf = inventory.map((_, i) => parsed.groups.findIndex(g => g.books.includes(i)));
    const withConcepts = inventory.flatMap((it, i) => (it.concepts.length ? [{ ...it, group: parsed.groups[groupOf[i]].title }] : []));
    if (new Set(withConcepts.map(x => x.group)).size > 1) {
        const existing = parsed.links.map(l => [`B${l.from.book}`, `B${l.to.book}`]);
        const moreRaw = await run({ system: MAP_SYSTEM, prompt: critiquePrompt({ existing, books: withConcepts, language }) }, { label: 'critique' });
        const more = setApart(acceptLinks(parseSynthesis(moreRaw).links, refs, [...parsed.links, ...parsed.noticed]).filter(({ from, to }) => groupOf[from.book] !== groupOf[to.book]), parsed.series);
        parsed.links.push(...more.links.slice(0, 64));
        parsed.noticed.push(...more.noticed);
    }
    return parsed;
}

function remapSide(side, prevDocs, documents, newIdxById) {
    if (!side || !Number.isInteger(side.book)) return null;
    const prev = prevDocs[side.book];
    const newIdx = prev ? newIdxById.get(prev.id) : null;
    if (newIdx == null || documents[newIdx].duplicateOf) return null;
    const next = documents[newIdx];
    if (side.wikiEntryId || side.articleId) {
        const match = (next.wikiEntries || []).find(w => w.id === (side.articleId ?? side.wikiEntryId));
        return match ? { book: newIdx, bookId: next.id, wikiId: match.wikiId, wikiEntryId: match.id, articleId: match.id, articleIndex: match.articleIndex, wikiTitle: match.title, page: match.page } : null;
    }
    if (side.note != null) {
        const oldNote = prev.notes?.[side.note], newNote = next.notes?.[side.note];
        if (!oldNote || !newNote || oldNote.quote !== newNote.quote) return null;
        return { book: newIdx, bookId: next.id, note: side.note, ...(newNote.id ? { noteId: newNote.id } : {}) };
    }
    return { book: newIdx, bookId: next.id };
}

function remapPrevious(prevGraph, documents, contentChanged, wikiChanged) {
    const prevDocs = prevGraph.documents || [], idxById = new Map(documents.map((d, i) => [d.id, i]));
    const assigned = new Set();
    const groups = (prevGraph.groups || []).slice(0, 64).map(g => {
        const books = (g.books || []).map(oi => idxById.get(prevDocs[oi]?.id)).filter(ni => ni != null && !assigned.has(ni));
        books.forEach(ni => assigned.add(ni));
        return { title: g.title, books };
    }).filter(g => g.books.length);
    const drop = side => contentChanged.has(side.book) || (wikiChanged.has(side.book) && Boolean(side.articleId || side.wikiEntryId));
    const seen = new Set(), links = [];
    for (const l of prevGraph.links || []) {
        const from = remapSide(l.from, prevDocs, documents, idxById), to = remapSide(l.to, prevDocs, documents, idxById);
        if (!from || !to || from.book === to.book || drop(from) || drop(to)) continue;
        const key = linkPairKey(from, to);
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({ from, to, ...(l.relation ? { relation: l.relation } : {}), why: l.why, ...(l.editionMatch ? { editionMatch: true } : {}) });
    }
    const maps = (prevGraph.maps || []).slice(0, 64).map(m => ({ title: m.title, books: [...new Set((m.books || []).map(oi => idxById.get(prevDocs[oi]?.id)).filter(ni => ni != null))] })).filter(m => m.books.length);
    const series = (prevGraph.series || []).slice(0, 24).map(s => ({ name: s.name, books: (s.books || []).map(m => { const ni = idxById.get(m.bookId || prevDocs[m.book]?.id); return ni != null ? { book: ni, bookId: documents[ni].id, order: m.order } : null; }).filter(Boolean).sort((a, b) => a.order - b.order) })).filter(s => s.books.length >= 2);
    const themes = (prevGraph.themes || []).slice(0, 48).map(th => {
        const refs = (th.refs || []).map(r => remapSide(r, prevDocs, documents, idxById)).filter(r => r && !drop(r));
        const books = [...new Set(refs.map(r => r.book))];
        return books.length >= 2 ? { title: th.title, summary: th.summary, refs, books } : null;
    }).filter(Boolean);
    const removed = prevDocs.filter(d => !idxById.has(d.id)).length;
    return { groups, maps, series, themes, links, assigned, removed };
}

/** Runs incremental synthesis when few books changed, otherwise full synthesis; then aligns editions and follows series. */
export async function synthesizeMap({ prevGraph, documents, contentChangedIds = new Set(), wikiChangedIds = new Set(), language = 'Türkçe', langCode = 'tr', loadSources, addNote, seriesLimit, reportSeries, run }) {
    const lang = normalizeLanguage(language);
    let calls = 0;
    const countedRun = (req, meta) => { calls += 1; return run(req, meta); };
    const prevDocs = prevGraph?.documents || [], prevIds = new Set(prevDocs.map(d => d.id));
    const hasPrev = Boolean(prevGraph && prevDocs.length && (prevGraph.groups || []).length);

    let graph;
    if (!hasPrev) {
        graph = { ...await synthesizeFull(documents, countedRun, lang), mode: 'full' };
    } else {
        const contentChanged = new Set(), wikiChanged = new Set(), changed = new Set();
        documents.forEach((doc, i) => {
            if (contentChangedIds.has(doc.id) || !prevIds.has(doc.id)) { contentChanged.add(i); changed.add(i); }
            else if (wikiChangedIds.has(doc.id)) { wikiChanged.add(i); changed.add(i); }
        });
        if (changed.size >= documents.length || changed.size > Math.max(4, Math.floor(documents.length * 0.4))) {
            graph = { ...await synthesizeFull(documents, countedRun, lang), mode: 'full' };
        } else {
            const remapped = remapPrevious(prevGraph, documents, contentChanged, wikiChanged);
            const unassigned = documents.map((_, i) => i).filter(i => !remapped.assigned.has(i));
            if (!changed.size && !unassigned.length) {
                graph = { groups: remapped.groups, maps: remapped.maps, themes: remapped.themes, series: remapped.series, links: remapped.links, mode: remapped.removed ? 'prune' : 'noop' };
            } else {
                const { refs, inventory } = buildInventory(documents);
                const groupTitle = i => remapped.groups.find(g => g.books.includes(i))?.title || null;
                const payload = {
                    existingGroups: remapped.groups.map((g, gi) => ({ id: `G${gi}`, title: g.title, books: g.books.map(i => `B${i}`) })),
                    existingSeries: remapped.series.map(s => ({ name: s.name, books: s.books.map(m => ({ book: `B${m.book}`, title: documents[m.book].title, order: m.order })) })),
                    unassignedBooks: unassigned.map(i => `B${i}`),
                    changedBooks: [...changed].map(i => ({ ...inventory[i], currentGroup: groupTitle(i), change: contentChanged.has(i) ? (prevIds.has(documents[i].id) ? 'updated' : 'added') : 'wiki-updated' })),
                    unchangedBooks: inventory.filter((_, i) => !changed.has(i) && inventory[i].concepts.length).slice(0, 28).map(it => ({ ...it, group: groupTitle(resolveBook(it.id)) }))
                };
                const raw = await countedRun({ system: MAP_SYSTEM, prompt: incrementalPrompt({ payload, language: lang, unassignedCount: unassigned.length, maxNewGroups: Math.max(0, 64 - remapped.groups.length) }) }, { label: 'incremental' });
                const cand = parseSynthesis(raw);
                const groups = remapped.groups.map(g => ({ title: g.title, books: [...g.books] }));
                const dropFrom = i => groups.forEach(g => { const at = g.books.indexOf(i); if (at >= 0) g.books.splice(at, 1); });
                const findGrp = ref => (/^G\d+$/u.test(ref) ? groups[Number(ref.slice(1))] : groups.find(g => g.title.toLowerCase() === ref.toLowerCase()));
                for (const a of cand.assigns) { const bi = resolveBook(a.book), target = findGrp(a.group); if (bi >= 0 && bi < documents.length && target && (!remapped.assigned.has(bi) || changed.has(bi))) { dropFrom(bi); target.books.push(bi); } }
                for (const ng of cand.groups) {
                    if (groups.filter(g => g.books.length).length >= 64) break;
                    const picked = ng.books.map(resolveBook).filter(bi => bi >= 0 && bi < documents.length && (!remapped.assigned.has(bi) || changed.has(bi)));
                    if (picked.length) { picked.forEach(dropFrom); groups.push({ title: ng.title, books: [...new Set(picked)] }); }
                }
                const assignedNow = new Set(groups.flatMap(g => g.books));
                for (const i of unassigned) if (!assignedNow.has(i)) (groups[0] ||= { title: say(langCode, 'atlas.all'), books: [] }).books.push(i);
                const effectiveSeries = continueSeries(remapped.series, parseSeries(cand.series, documents));
                const fresh = setApart(acceptLinks(cand.links, refs, remapped.links), effectiveSeries);
                graph = {
                    groups: groups.filter(g => g.books.length),
                    courses: cand.courses.length ? parseCourses(cand.courses, documents) : undefined,
                    maps: updateByName(remapped.maps, parseNamed(cand.maps, documents)),
                    series: effectiveSeries,
                    themes: updateByName(remapped.themes, parseThemes(cand.themes, refs, effectiveSeries)),
                    links: [...remapped.links, ...fresh.links], noticed: fresh.noticed, editionPairs: cand.editions, mode: 'incremental'
                };
            }
        }
    }

    const changedIds = new Set([...contentChangedIds, ...wikiChangedIds, ...documents.map(d => d.id).filter(id => !prevIds.has(id))]);
    await alignEditions({ documents, graph, previous: prevGraph?.editionPairs || [], changedIds, loadSources, addNote, run: countedRun, language: lang });
    const { noticed } = graph;
    delete graph.noticed;
    const seriesMissing = await followSeries({ documents, graph, noticed, changedIds, limit: seriesLimit, language: lang, report: reportSeries, run: countedRun });
    if (calls && ['noop', 'prune'].includes(graph.mode)) graph.mode = 'incremental';

    if (graph.mode === 'full' || graph.courses) {
        const autoByIdx = new Map();
        for (const c of graph.courses || []) for (const idx of c.books) autoByIdx.set(idx, c.title);
        documents.forEach((doc, i) => {
            if (doc.kind !== 'nonfiction' || doc.course) delete doc.autoCourse;
            else if (autoByIdx.has(i)) doc.autoCourse = autoByIdx.get(i);
            else if (graph.mode === 'full') delete doc.autoCourse;
        });
    }
    const topicIndex = buildTopicIndex(documents, langCode);
    return { ...graph, topicIndex, seriesMissing, synthesisCalls: calls };
}
