// Ranked search across library map entries using shared text folding.
import { fold } from '../fold.js';

const cache = new WeakMap();

/** Folds an entry's title and text without its owning book's title, so searching a book name never floods results with its notes. */
function foldedOf(entry, titleById) {
    if (cache.has(entry)) return cache.get(entry);
    let body = String(entry.keywords || '');
    if (entry.kind !== 'book') {
        for (const id of entry.ownerBookIds || []) {
            const raw = titleById.get(id);
            if (!raw) continue;
            const bare = raw.replace(/\s*\(\d+\s*s\.\)$/u, '');
            if (body.startsWith(raw)) body = body.slice(raw.length).trim();
            else if (bare && body.startsWith(bare)) body = body.slice(bare.length).trim();
        }
    }
    const result = { title: fold(String(entry.title || '')).trim(), body: fold(body).trim() };
    cache.set(entry, result);
    return result;
}

export const holdsWords = (text, query) => {
    const words = fold(String(query || '')).trim().split(' ').filter(Boolean);
    if (!words.length) return true;
    const hay = fold(String(text || ''));
    return words.every(word => hay.includes(word));
};

/** Returns [{ entry, named }] ordered by match strength: exact title, prefix, word start, title words, body only. */
export function searchEntries(entries, query, all = entries) {
    const phrase = fold(String(query || '')).trim();
    const words = phrase.split(' ').filter(Boolean);
    if (!words.length) return entries.map(entry => ({ entry, named: true }));

    const titleById = new Map();
    for (const item of all) if (item.kind === 'book') titleById.set(item.id, item.title);

    const found = [];
    for (const entry of entries) {
        const { title, body } = foldedOf(entry, titleById);
        if (!words.every(word => title.includes(word) || body.includes(word))) continue;
        const spaced = ` ${title.replace(/[^\p{L}\p{N}]+/gu, ' ')}`;
        const starts = word => spaced.includes(` ${word}`);
        const rank = title === phrase ? 0
            : title.startsWith(phrase) ? 1
            : starts(phrase) ? 2
            : words.every(starts) ? 3
            : words.every(word => title.includes(word)) ? 4
            : 5;
        found.push({ entry, rank, named: rank < 5 });
    }
    return found.sort((a, b) => a.rank - b.rank || b.entry.links.size - a.entry.links.size || a.entry.id - b.entry.id);
}
