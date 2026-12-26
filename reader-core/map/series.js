// Shared series grouping and heading helpers for the library map.
import { volumeOf } from '../order.js';
import { subjectKey } from '../wiki/names.js';

export const normalizeConceptKey = text => subjectKey(text);

const STRUCTURAL = new Set([
    'giris', 'sonuc', 'ozet', 'onsoz', 'kunye', 'kaynakca', 'not', 'notlar', 'bolum',
    'introduction', 'conclusion', 'summary', 'preface', 'notes', 'chapter'
]);

/** Bare section labels carry no subject meaning for map bridges or the topic index. */
export function isStructuralHeading(title) {
    const words = subjectKey(title)
        .replace(/^(?:(?:bolum|chapter)\s+)?\d+(?:\s+\d+)*\s+/u, '')
        .replace(/\s+\d+$/u, '');
    return STRUCTURAL.has(words);
}

/**
 * Groups books into ordered series: explicit saved series first, then title-parsed volume markers,
 * then unnumbered companion titles sharing an established 2+ volume prefix.
 */
export function groupLibrarySeries(books = [], savedSeries = []) {
    const byId = new Map(books.map(b => [b.id, b]));
    const assigned = new Map();

    for (const group of Array.isArray(savedSeries) ? savedSeries : []) {
        const name = String(group?.name || group?.title || '').trim();
        if (!name || !Array.isArray(group.books)) continue;
        const members = [];
        for (const item of group.books) {
            const bookId = typeof item === 'string' ? item : (item?.bookId || item?.id);
            if (!bookId || !byId.has(bookId) || assigned.has(bookId)) continue;
            const order = Number(item?.order ?? item?.volume);
            members.push({ bookId, order: Number.isFinite(order) && order > 0 ? order : null });
        }
        if (members.length >= 2) {
            members.forEach((m, i) => assigned.set(m.bookId, { name, order: m.order ?? i + 1 }));
        }
    }

    const buckets = new Map();
    const put = (name, book, order) => {
        const key = subjectKey(name);
        if (!key) return;
        if (!buckets.has(key)) buckets.set(key, { name, members: [] });
        buckets.get(key).members.push({ book, order });
    };

    for (const book of books) {
        if (!book?.id || book.series === '') continue;
        const manual = typeof book.series === 'string' ? book.series.trim() : '';
        if (manual) { put(manual, book, volumeOf(book.title)?.volume ?? 9999); continue; }
        const fixed = assigned.get(book.id);
        if (fixed) { put(fixed.name, book, fixed.order); continue; }
        const parsed = volumeOf(book.title);
        if (parsed) put(parsed.name, book, parsed.volume);
    }

    const established = [...buckets.entries()]
        .filter(([, b]) => b.members.length >= 2 && b.name.length >= 4)
        .sort((a, b) => b[0].length - a[0].length);
    const placed = new Set([...buckets.values()].flatMap(b => b.members.map(m => m.book.id)));
    for (const book of books) {
        if (!book?.id || placed.has(book.id)) continue;
        const titleKey = subjectKey(book.title);
        const home = established.find(([key]) => titleKey === key || titleKey.startsWith(`${key} `));
        if (!home) continue;
        const maxOrder = home[1].members.reduce((m, x) => Math.max(m, x.order || 0), 0);
        home[1].members.push({ book, order: maxOrder + 1 });
        placed.add(book.id);
    }

    return [...buckets.values()]
        .filter(b => b.members.length >= 2)
        .map(b => {
            b.members.sort((a, b) => (a.order ?? 99999) - (b.order ?? 99999) || a.book.title.localeCompare(b.book.title));
            return {
                name: b.name,
                key: subjectKey(b.name),
                books: b.members.map((m, i) => ({ bookId: m.book.id, title: m.book.title, order: m.order ?? i + 1, book: m.book }))
            };
        })
        .sort((a, b) => b.books.length - a.books.length || a.name.localeCompare(b.name));
}
