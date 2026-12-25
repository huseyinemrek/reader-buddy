// The body of a wiki page as plain words: for the characters, the vault, the concept map, and the check of what a model wrote.
const TOKEN = /<!--[\s\S]*?-->|<(style|svg|script)\b[\s\S]*?<\/\1\s*>|<(\/?)([a-z][a-z0-9]*)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</giu;
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'cite', 'code', 'em', 'i', 'mark', 'q', 'rp', 'rt', 'ruby', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u']), EMPTY = new Set(['br', 'hr', 'img', 'col', 'wbr', 'slot']);
const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '’', nbsp: ' ' };

export const escaped = text => String(text).replace(/[&<>"]/gu, sign => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign]);
/** Words out of HTML: without the signs for signs and the brackets of links. */
export const plain = text => text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/giu, (whole, number, hex, name) => number ? String.fromCodePoint(Number(number)) : hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : SIGNS[name] ?? whole)
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_, name, label) => label || name);
/** What the notes of a reading are written in, `code` and listings between lines of ```, as HTML. */
export const htmlOf = text => text.split(/^```\w*\n([\s\S]*?)\n?```$/mu).map((piece, i) => i % 2 ? `<pre>${escaped(piece)}</pre>` : escaped(piece).replace(/`([^`]+)`/gu, '<code>$1</code>')).join('');
/** "145,150-152" as numbers. */
export const numbersOf = list => [...(list || '').matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/gu)].flatMap(([, from, to = from]) => Array.from({ length: Math.min(200, Math.max(1, to - from + 1)) }, (_, i) => Number(from) + i));
export const attributeOf = (attributes, name) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'iu').exec(attributes)?.slice(1).find(value => value !== undefined) ?? '';

/** What the body says, piece by piece: [{ kind: 'lead' | 'card' | 'quote' | 'section', heading, text, sources }]. */
export function partsOf(html) {
    const parts = [], open = [];
    let words = '', heading = null, label = '';
    const within = test => open.some(test), named = name => within(({ names }) => names.includes(name)), flush = () => {
        const text = plain(words).replace(/\s+/gu, ' ').trim();
        words = '';
        if (!text || within(({ tag }) => tag === 'nav')) return;
        const own = open.findLast(({ tag }) => !INLINE.has(tag))?.tag || '', sources = [...new Set(open.flatMap(({ from }) => from))];
        if (/^h[1-6]$/u.test(own)) heading = text;
        else if (named('infobox')) { if (own === 'th' || own === 'dt') label = text; else if (label && (own === 'td' || own === 'dd')) parts.push({ kind: 'card', heading: label, text, sources }); }
        else if (named('lead')) parts.push({ kind: 'lead', heading: null, text, sources });
        else parts.push({ kind: within(({ tag }) => tag === 'blockquote') ? 'quote' : 'section', heading, text, sources });
    };
    for (const [whole, skipped, closing, name = '', attributes = ''] of html.matchAll(TOKEN)) {
        const tag = name.toLowerCase();
        if (skipped || whole.startsWith('<!--')) continue;
        if (!tag) { words += whole; continue; }
        const at = closing ? open.findLastIndex(one => one.tag === tag) : -1, from = closing ? open[at]?.from || [] : numbersOf(attributeOf(attributes, 'data-from'));
        if (!INLINE.has(tag) || from.length) flush();   // words with numbers of their own are a piece of their own
        if (at >= 0) open.length = at;
        else if (!closing && !EMPTY.has(tag) && !attributes.endsWith('/')) open.push({ tag, names: attributeOf(attributes, 'class').split(/\s+/u), from });
    }
    flush();
    return parts;
}
