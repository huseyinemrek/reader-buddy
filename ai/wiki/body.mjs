// The inside of a wiki page as its author, the model, designed it: HTML with the numbers of the passages it draws on in `data-from`.
// What of it may run on the screen is decided where it is shown (reader-core/wiki/body.js).
import { fold } from '../../reader-core/fold.js';
import { attributeOf, escaped, numbersOf, plain } from '../../reader-core/wiki/parts.js';

const wordsOf = text => fold(plain(text)).replace(/["“”„«»]/gu, '').replace(/\s+/gu, ' ').trim();
/**
 * The body with only numbers that `passages` (a Map to their text) has. A listing that names its lines and is empty gets them as they
 * stand in the book, and a <blockquote> that no passage holds goes: what is shown as a quotation is one.
 */
export function checkBody(html, passages) {
    return html.replace(/\sdata-from\s*=\s*(?:"([^"]*)"|'([^']*)')/giu, (_, a, b) => { const known = [...new Set(numbersOf(a ?? b))].filter(number => passages.has(number)); return known.length ? ` data-from="${known.join(',')}"` : ''; })
        .replace(/(<pre\b[^>]*\sdata-from="([\d,]+)"[^>]*>)\s*<\/pre>/giu, (_, open, list) => `${open}${escaped(list.split(',').map(number => passages.get(Number(number))).join('\n'))}</pre>`)
        .replace(/<blockquote\b([^>]*)>([\s\S]*?)<\/blockquote>/giu, (whole, attributes, inner) => {
            const words = wordsOf(inner.replace(/<(cite|footer|figcaption)\b[\s\S]*?<\/\1>/giu, '').replace(/<[^>]+>/gu, ' '));
            return words && [attributes, ...[...inner.matchAll(/<[a-z]+\b([^>]*)>/giu)].map(([, own]) => own)].flatMap(own => numbersOf(attributeOf(own, 'data-from'))).some(number => wordsOf(passages.get(number)).includes(words)) ? whole : '';
        });
}
