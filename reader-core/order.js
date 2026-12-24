// How the library is put in order and filtered. Pure functions: a list in, a list out.
import { fold } from './fold.js';

const NON_SERIES_PREFIX = /^(?:chapter|bölüm|part|section|unit|lesson|lecture|appendix|ek|week|day|year|edition|baskı)\b/iu;
const VOLUMES = [
    /^(.{2,}?)[\s,:–—_-]+(?:(?:vol(?:ume)?\.?|book|cilt|kitap|no\.?|#)\s*(\d{1,3})|(\d{1,3})\.?\s*(?:cilt|kitap))(?:\s*(?:\([^()]*\)|[:–—-]\s*.+))?$/iu,
    /^(\p{L}.{2,}?)\s+(\d{1,2})\s*(?:[-–—:]\s*.+|$)/u
];
const cleanSeriesName = raw => String(raw || '').replace(/[,:;\s–—-]+$/u, '').trim();
const keyOf = name => String(name || '').normalize('NFKC').toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const searchText = value => fold(String(value || '').replace(/[_\p{Pd}]+/gu, ' '));

/** { name, volume } from a title, or null. */
export function volumeOf(title) {
    const text = String(title || '').replace(/\.(?:pdf|epub|htmlz?|zip)$/iu, '').trim();
    if (!text) return null;
    for (const pattern of VOLUMES) {
        const found = pattern.exec(text);
        if (!found) continue;
        const name = cleanSeriesName(found[1]);
        const volume = Number(found[2] || found[3]);
        if (name.length >= 2 && !NON_SERIES_PREFIX.test(name) && volume >= 1 && volume <= 999) {
            return { name, volume };
        }
    }
    return null;
}

/** Books of one series together, in the order of their volumes: [{ name, books }]; the rest come last, with an empty name. */
export function groupSeries(books) {
    const groups = new Map(), rest = [];
    for (const book of books) {
        const found = volumeOf(book.title);
        if (!found) { rest.push(book); continue; }
        const key = keyOf(found.name);
        if (!groups.has(key)) groups.set(key, { name: found.name, books: [] });
        groups.get(key).books.push({ book, volume: found.volume });
    }
    const series = [];
    for (const [key, group] of groups) if (group.books.length > 1) series.push([key, group]); else rest.push(group.books[0].book);
    // A volume without a number ("Harry Potter and the Cursed Child") goes with the series it is named after.
    const alone = rest.filter(book => {
        const titleKey = keyOf(book.title);
        const home = series.find(([key]) => titleKey === key || titleKey.startsWith(`${key} `));
        home?.[1].books.push({ book, volume: Infinity });
        return !home;
    });
    const sorted = series.map(([, { name, books: own }]) => ({ name, books: own.sort((a, b) => a.volume - b.volume).map(entry => entry.book) }));
    return alone.length ? [...sorted, { name: '', books: books.filter(book => alone.includes(book)) }] : sorted;
}

export function sortBooks(books, sort, loc = 'tr') {
    const compare = {
        recent: (a, b) => (b.read || b.added || 0) - (a.read || a.added || 0),
        added: (a, b) => (b.added || 0) - (a.added || 0),
        title: (a, b) => a.title.localeCompare(b.title, loc, { numeric: true, sensitivity: 'base' }),
        own: (a, b) => (a.place ?? -1) - (b.place ?? -1) || (b.added || 0) - (a.added || 0)   // books added since stand first
    }[sort];
    return [...books].sort(compare || ((a, b) => (b.read || b.added || 0) - (a.read || a.added || 0)));
}

/** The whole order after the shown part of it was put in a new one: books not shown keep their places. */
export function mergeOrder(all, shown) {
    const moved = new Set(shown), next = shown[Symbol.iterator]();
    return all.map(id => moved.has(id) ? next.next().value : id);
}

/** The most recently read unfinished book, or null. */
export function latestReadingBook(books) {
    const lastRead = book => Number(book.read) || Number(book.added) || 0;
    return books.reduce((latest, book) => {
        const percent = Math.max(0, Math.min(100, Number(book.progress) || 0));
        if (percent >= 99.5 || !(Math.round(percent) > 0)) return latest;
        if (!latest) return book;
        const diff = lastRead(book) - lastRead(latest);
        return diff > 0 || (diff === 0 && book.id < latest.id) ? book : latest;
    }, null);
}

/** Filter books by toRead, kind, shelf, and search query; returns { inScope, shown, terms }. */
export function filterBooks(books, { kind = 'all', shelf = 'all', toRead = false, query = '' } = {}) {
    const terms = searchText(query).split(' ').filter(Boolean);
    const inScope = toRead ? books.filter(book => Boolean(book.to_read)) : books;
    const shown = inScope.filter(book => {
        if (kind !== 'all' && (book.kind || '') !== kind) return false;
        if (shelf !== 'all' && (book.shelf || '') !== shelf) return false;
        if (!terms.length) return true;
        const hay = searchText(`${book.title} ${book.source_name || ''}`);
        return terms.every(term => hay.includes(term));
    });
    return { inScope, shown, terms };
}
