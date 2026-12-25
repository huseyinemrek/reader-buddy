// What a reader may see of the wikis of one book or of a whole series. Pure functions: the wikis as the server gives them
// ({ book, kind, articles, own, … }, a place in them being `at`, 0 to 1) and how far each volume has been read.
import { subjectKey } from './names.js';
import { escaped, htmlOf } from './parts.js';

/** How far a volume may be shown: all of a book that tells no story, otherwise up to where it has been read. */
export const limitOf = wiki => wiki.kind === 'nonfiction' || wiki.progress >= 99.5 ? 1 : wiki.progress / 100;

/** Tells of the numbers of a page whether the reader has been there; undefined for one it does not have. `limits`: a Map from a book to how far it may be shown. */
export function readerOf(page, limits) {
    const read = new Map(page.sources.map(({ number, book, at }) => [number, at <= (limits.get(book) ?? 0)]));
    return number => read.get(number);
}
/** A page with what the reading noted in volumes that no written page covers yet: every note a paragraph with its place. */
function withNotes(page, volumes, series) {
    let last = Math.max(0, ...page.sources.map(({ number }) => number));
    const sources = [], told = volumes.map(({ wiki, facts }) => `<section>${series ? `<h2>${escaped(wiki.title)}</h2>` : ''}${facts.map(fact => { sources.push({ ...fact, number: last += 1, book: wiki.book }); return `<div data-from="${last}">${htmlOf(fact.text)}</div>`; }).join('')}</section>`);
    return { ...page, body: page.body + told.join(''), sources: [...page.sources, ...sources] };
}

/**
 * The entries of all volumes, joined by name: { open, hidden, unwritten }. An entry holds { key, title, topic, character, page, isRead,
 * ties, volumes: [{ wiki, facts, picture, ties }], missing }: `page` is its one page for all volumes and `missing` the volumes it does
 * not cover yet. `hidden` counts the entries of which nothing is open yet, `unwritten` those without a written page.
 */
export function entriesOf(volumes) {
    const entries = new Map(), limits = new Map(volumes.map(({ wiki, limit }) => [wiki.book, limit]));
    for (const { wiki, limit } of volumes) for (const { key, title, topic, character, facts, ties, page, picture } of wiki.articles) {
        const entry = entries.get(key) || { key, title, topic, first: facts[0]?.at ?? 0, volumes: [] }, open = facts.filter(({ at }) => at <= limit);
        entry.character ||= character;
        entry.page ||= page;
        if (open.length) entry.volumes.push({ wiki, article: key, facts: open, picture, ties: ties.filter(({ at }) => at <= limit) });
        entries.set(key, entry);
    }
    const open = [];
    for (const entry of entries.values()) {
        const { page, volumes: met } = entry, isRead = page && readerOf(page, limits), begun = page?.sources.some(({ number }) => isRead(number));
        if (!met.length && !begun) continue;
        const wiki = met[0]?.wiki || volumes.find(({ wiki: { book } }) => book === page.book).wiki;
        if (!met.length) met.push({ wiki, article: entry.key, facts: [], picture: null, ties: [] });
        const missing = met.filter(({ wiki: { book } }) => !page?.covers.includes(book)), shown = withNotes(page || { body: '', sources: [], ties: [] }, missing, met.length > 1);
        const own = readerOf(shown, limits);
        open.push({ ...entry, page: shown, isRead: own, missing, written: Boolean(page), ties: shown.ties.filter(({ sources }) => sources.every(own)) });
    }
    return { open, hidden: entries.size - open.length, unwritten: [...entries.values()].filter(({ page }) => !page).length };
}

/** What an entry is tied to, itself left out: [{ relation, to, key }]. Its page tells it better than the notes of the reading. */
export function tiesOf(entry) {
    const ties = new Map();
    for (const { to, relation } of [...entry.ties, ...[...entry.volumes].reverse().flatMap(({ ties: noted }) => noted)]) { const key = subjectKey(to); if (key !== entry.key && !ties.has(key)) ties.set(key, { relation, to, key }); }
    return [...ties.values()];
}

/** The weight of each entry: how much is told of it and how many others lead to it. */
export function weigh(open) {
    const weights = new Map(open.map(({ key, volumes, page }) => [key, volumes.reduce((sum, { facts }) => sum + facts.length, 0) + page.sources.length / 6]));
    for (const entry of open) for (const { key } of tiesOf(entry)) if (weights.has(key)) weights.set(key, weights.get(key) + 0.6);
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
