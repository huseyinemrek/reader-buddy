// Text as a search compares it: case, accents, ligatures, curly quotes, dashes and runs of white space make no difference.
const SAME = new Map([...[...'‘’‚‛ʼ′'].map(c => [c, "'"]), ...[...'“”„‟″'].map(c => [c, '"']), ...[...'\u2010\u2011\u2012–—―'].map(c => [c, '-']), ['ı', 'i'], ['ς', 'σ']]);
const NO_LETTER = /[\u00ad\u200b-\u200d\u2060\ufeff\u0640]/u, known = new Map();
// Accents a reader leaves out when typing. The voicing marks of Japanese and the vowel signs of India change the letter, and stay.
const MARKS = /[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670]/gu;

function foldLetter(letter) {
    if (!known.has(letter)) known.set(letter, SAME.get(letter) ?? (NO_LETTER.test(letter) ? '' : /\s/u.test(letter) ? ' ' : letter.normalize(/[\u3040-\u30ff\uac00-\ud7af]/u.test(letter) ? 'NFKC' : 'NFKD').replace(MARKS, '').toLowerCase()));
    return known.get(letter);
}
export function fold(text) {
    let folded = '';
    for (const letter of text) { const part = foldLetter(letter); if (part !== ' ' || folded && !folded.endsWith(' ')) folded += part; }
    return folded;
}
/** Where letters `from` to `to` of the folded text stand in `text` itself. */
export function unfold(text, from, to) {
    let at = 0, length = 0, start = -1, space = true;
    for (const letter of text) {
        const part = foldLetter(letter), taken = part === ' ' && space ? 0 : part.length;
        if (taken) { if (start < 0 && length + taken > from) start = at; length += taken; space = part === ' '; }
        at += letter.length;
        if (length >= to) return [start, at];
    }
    return [Math.max(0, start), text.length];
}

/** The most finds a search shows. */
export const MOST = 500;

/** Where `words` stand in the folded paragraphs: [paragraph, letter], in order. One pass over the text. */
export function findWords(texts, words, most = MOST) {
    const found = [];
    // One letter finds too much; one Chinese or Japanese character is a word.
    if (words.length > 1 || /[\u3040-\u30ff\u3400-\u9fff]/u.test(words)) for (let i = 0; i < texts.length; i += 1) for (let at = texts[i].indexOf(words); at >= 0; at = texts[i].indexOf(words, at + words.length)) { found.push([i, at]); if (found.length === most) return found; }
    return found;
}
/** The words around a find, cut between words: [before, found, after]. */
export function snippet(text, at, length, room = 42) {
    let from = Math.max(0, at - room), to = Math.min(text.length, at + length + 2 * room);
    while (from > 0 && from < at && !/\s/u.test(text[from - 1])) from += 1;
    while (to < text.length && to > at + length && !/\s/u.test(text[to])) to -= 1;
    return [(from ? '…' : '') + text.slice(from, at).trimStart(), text.slice(at, at + length), text.slice(at + length, to) + (to < text.length ? '…' : '')];
}
