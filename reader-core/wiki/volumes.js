// What a reader may see of the wikis of one book or of a whole series. Pure functions: the wikis as the server gives them
// ({ book, kind, articles, own, … }, a place in them being `at`, 0 to 1) and how far each volume has been read.
import { subjectKey } from './names.js';

/** How far a volume may be shown: all of a book that tells no story, otherwise up to where it has been read. */
export const limitOf = wiki => wiki.kind === 'nonfiction' || wiki.progress >= 99.5 ? 1 : wiki.progress / 100;

/**
 * The part of a long page that is open, or null when nothing of it is. A paragraph opens when all it draws on has been read; one that
 * names nothing opens with the next one of its section that does. `limits`: a Map from a book to how far it may be shown;
 * `met`: whether the reader has come upon the subject at all, for then the introduction is theirs.
 */
export function openPage(page, limits, met = false) {
    if (!page) return null;
    const read = new Map(page.sources.map(({ number, book, at }) => [number, at <= (limits.get(book) ?? 0)])), sourced = ({ sources }) => sources.length > 0, open = part => part.sources.every(number => read.get(number) ?? true);
    const beside = (part, i) => page.parts.slice(i).find(other => sourced(other) && other.heading === part.heading) || page.parts.findLast((other, n) => n < i && sourced(other) && other.kind === 'section');
    const parts = page.parts.filter((part, i) => sourced(part) ? open(part) : part.kind !== 'section' || open(beside(part, i) || part));
    if (!met && !parts.some(part => sourced(part) && part.kind !== 'link')) return null;
    // A heading over paragraphs that are partly hidden may tell what is in them.
    const count = list => list.filter(({ kind }) => kind === 'section').reduce((map, { heading }) => map.set(heading, (map.get(heading) || 0) + 1), new Map()), whole = count(page.parts), shown = count(parts);
    return { ...page, parts: parts.map(part => part.kind === 'section' && shown.get(part.heading) < whole.get(part.heading) ? { ...part, veiled: true } : part) };
}

/**
 * The entries of all volumes, joined by name: { open, hidden }. An entry holds { key, title, topic, character, volumes: [{ wiki, facts,
 * page, picture, ties, unwritten }] } with only what is open; `hidden` counts the entries of which nothing is open yet.
 */
export function entriesOf(volumes) {
    const entries = new Map(), alias = new Map(), closed = new Set(), limits = new Map(volumes.map(({ wiki, limit }) => [wiki.book, limit]));
    for (const { wiki, limit } of volumes) for (const article of wiki.articles) {
        // A later volume may tell of somebody under a fuller name.
        const own = article.key, key = article.page?.continues ? alias.get(subjectKey(article.page.continues)) || subjectKey(article.page.continues) : alias.get(own) || own;
        alias.set(own, key);
        const facts = article.facts.filter(({ at }) => at <= limit), page = openPage(article.page, limits, facts.length > 0);
        if (!facts.length && !page) { closed.add(key); continue; }
        const entry = entries.get(key) || { key, title: article.title, topic: article.page?.topic || article.topic, character: article.character, first: article.facts[0]?.at ?? 0, volumes: [] };
        entry.character ||= article.character;
        entry.volumes.push({ wiki, article: article.key, facts, page, picture: article.picture, ties: article.ties.filter(({ at }) => at <= limit), unwritten: !article.page });
        entries.set(key, entry);
    }
    for (const [key, entry] of entries) {
        closed.delete(key);
        // One page for several volumes tells what those would tell each by itself.
        const joint = entry.volumes.find(({ page }) => page?.covers);
        if (joint) for (const volume of entry.volumes) if (joint.page.covers.includes(volume.wiki.book)) { volume.unwritten = false; if (volume !== joint) Object.assign(volume, { page: null, facts: [], told: true }); }
    }
    return { open: [...entries.values()], hidden: closed.size, alias };
}

/** What an entry is tied to, itself first: [{ relation, to, key }]. Pages tell it better than the notes of the reading. */
export function tiesOf(entry, alias) {
    const ties = new Map();
    for (const { page, ties: noted } of [...entry.volumes].reverse()) {
        for (const { kind, heading, text } of page?.parts || []) if (kind === 'link') add(heading, text);
        for (const { to, relation } of noted) add(to, relation);
    }
    function add(to, relation) { const key = alias.get(subjectKey(to)) || subjectKey(to); if (key !== entry.key && !ties.has(key)) ties.set(key, { relation, to, key }); }
    return [...ties.values()];
}

/** The weight of each entry: how much is told of it and how many others lead to it. */
export function weigh(open, alias) {
    const weights = new Map(open.map(({ key, volumes }) => [key, volumes.reduce((sum, { facts, page }) => sum + facts.length + (page?.sources.length || 0) / 6, 0)]));
    for (const entry of open) for (const { key } of tiesOf(entry, alias)) if (weights.has(key)) weights.set(key, weights.get(key) + 0.6);
    return weights;
}

/** Topics with their entries. A story is looked up by its people, so the fullest topics come first; anything else keeps the order of the book. */
export function topicsOf(open, fiction) {
    const topics = new Map();
    for (const entry of open) { const key = subjectKey(entry.topic); if (!topics.has(key)) topics.set(key, { title: entry.topic, entries: [] }); topics.get(key).entries.push(entry); }
    const list = [...topics.values()];
    if (fiction) list.sort((a, b) => b.entries.length - a.entries.length);
    return list;
}
