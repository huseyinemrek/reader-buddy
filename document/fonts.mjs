// The fonts a PDF carries, as fonts a page can be set with. PDF.js hands each over with its letters at places of its own
// (`fontChar`); here they get the table (cmap) that says which letter is which.
import { createHash } from 'node:crypto';

/** The tables of a font file: [[name, bytes]]. */
const tablesOf = data => Array.from({ length: data.readUInt16BE(4) }, (_, i) => { const at = 12 + 16 * i, from = data.readUInt32BE(at + 8); return [data.toString('latin1', at, at + 4), data.subarray(from, from + data.readUInt32BE(at + 12))]; });

/** Which glyph stands at a code, by the font's own table (formats 4 and 12). */
function glyphsOf(cmap) {
    const found = new Map();
    for (let i = 0; i < cmap.readUInt16BE(2); i += 1) {
        const at = cmap.readUInt32BE(8 + 8 * i), format = cmap.readUInt16BE(at);
        if (format === 12) for (let n = 0; n < cmap.readUInt32BE(at + 12); n += 1) { const [from, to, glyph] = [0, 4, 8].map(add => cmap.readUInt32BE(at + 16 + 12 * n + add)); for (let code = from; code <= to; code += 1) found.set(code, glyph + code - from); }
        if (format !== 4) continue;
        const twice = cmap.readUInt16BE(at + 6), row = (n, code) => cmap.readUInt16BE(at + 14 + n * twice + (n ? 2 : 0) + code);
        for (let n = 0; n < twice; n += 2) {
            const [to, from, delta, offset] = [0, 1, 2, 3].map(part => row(part, n));
            for (let code = from; code <= to && code < 0xffff; code += 1) {
                const glyph = offset ? cmap.readUInt16BE(at + 16 + 3 * twice + n + offset + 2 * (code - from)) : code;
                if (glyph) found.set(code, glyph + delta & 0xffff);
            }
        }
    }
    return found;
}

/** A table of [code, glyph] in rising order, in format 4: every letter a segment of its own. */
function cmapOf(letters) {
    const all = [...letters, [0xffff, 0]], count = all.length, power = 2 ** Math.floor(Math.log2(count)), table = Buffer.alloc(12 + 16 + 8 * count);
    [0, 1, 3, 1, 0, 12, 4, 16 + 8 * count, 0, 2 * count, 2 * power, Math.log2(power), 2 * (count - power)].forEach((value, i) => table.writeUInt16BE(value, 2 * i));
    all.forEach(([code, glyph], i) => { table.writeUInt16BE(code, 26 + 2 * i); table.writeUInt16BE(code, 28 + 2 * (count + i)); table.writeUInt16BE(i < count - 1 ? glyph - code & 0xffff : 1, 28 + 2 * (2 * count + i)); });
    return table;
}

const sum = bytes => { let total = 0; for (let i = 0; i < bytes.length; i += 4) total = total + (bytes.length - i >= 4 ? bytes.readUInt32BE(i) : Buffer.concat([bytes.subarray(i), Buffer.alloc(3)]).readUInt32BE(0)) >>> 0; return total; };

/** A font file with `letters` (letter -> fontChar) at their own codes, and the codes of those it has: { data, codes }; null when it has none. */
export function fontFile(data, letters) {
    const tables = new Map(tablesOf(data = Buffer.from(data)));
    if (!tables.has('cmap')) return null;
    const glyphs = glyphsOf(tables.get('cmap')), known = [...letters].map(([letter, char]) => [letter.codePointAt(0), glyphs.get(char.codePointAt(0))]).filter(([code, glyph]) => glyph && code < 0xffff).sort(([a], [b]) => a - b);
    if (!known.length) return null;
    tables.set('cmap', cmapOf(known));
    const names = [...tables.keys()].sort(), power = 2 ** Math.floor(Math.log2(names.length)), head = Buffer.alloc(12 + 16 * names.length), parts = [head];
    data.copy(head, 0, 0, 4);
    [names.length, 16 * power, Math.log2(power), 16 * (names.length - power)].forEach((value, i) => head.writeUInt16BE(value, 4 + 2 * i));
    let at = head.length;
    names.forEach((name, i) => {
        const bytes = Buffer.from(tables.get(name));
        if (name === 'head') bytes.writeUInt32BE(0, 8);
        head.write(name, 12 + 16 * i, 'latin1');
        [sum(bytes), at, bytes.length].forEach((value, n) => head.writeUInt32BE(value, 16 + 16 * i + 4 * n));
        parts.push(bytes, Buffer.alloc(-bytes.length & 3)); at += bytes.length + (-bytes.length & 3);
    });
    const file = Buffer.concat(parts), place = names.indexOf('head');
    if (place >= 0) file.writeUInt32BE(0xb1b0afba - sum(file) >>> 0, file.readUInt32BE(12 + 16 * place + 8) + 8);
    return { data: file, codes: known.map(([code]) => code) };
}

const STYLE = /[-,_ ]?(?:Roman|Regular|Book|Normal|Medium|Light|Semi|Demi|Bold|Black|Heavy|Italic|Ital|Oblique|It|Bd|SmallCaps|SC|PS|MT|\d+)$/u;
/** The typeface a font belongs to, by its name: without what only says how it is drawn. */
function typefaceOf(title) { const less = title.replace(STYLE, ''); return !less || less === title ? title : typefaceOf(less); }

/**
 * The fonts the blocks are set in. `used`: a Map from PDF.js's name of a font to { title, data, letters, italic, bold, mono }. The runs name theirs (`face`);
 * the one most of the text is set in is the book's own and need not be named. Returns [{ family, main, file, italic, bold, mono, letters, data }]:
 * a font the file holds in several parts is one family, and `main` says that it belongs to the typeface of the text.
 */
export function fontsOf(blocks, used) {
    const lists = blocks.flatMap(block => [block.inlines || [], ...(block.rows?.flat() || [])]), runs = lists.flat().filter(run => run.face), told = new Map(), made = [];
    for (const { face, text, italic, bold } of runs) if (!italic && !bold) told.set(face, (told.get(face) || 0) + text.length);
    const [text] = [...told].sort(([, a], [, b]) => b - a)[0] || [], families = new Map([[text, 0]]), upright = new Set([...told.keys()].map(typefaceOf));
    // A slanted or heavy font of another name, set among the words of the text, is the text's own italic or bold.
    const ofText = title => typefaceOf(title) === typefaceOf(text) || !upright.has(typefaceOf(title)) && lists.some(list => [title, text].every(face => list.some(run => run.face === face)));
    // Many files name one font anew on every page: a part is kept for the letters no fuller part has.
    for (const [title, parts] of Map.groupBy([...used.values()].filter(({ title, data }) => data && runs.some(run => run.face === title)), ({ title }) => title)) {
        const have = new Set(), main = ofText(title);
        for (const { data, letters, italic, bold, mono } of parts.sort((a, b) => b.letters.size - a.letters.size)) {
            const part = fontFile(data, new Map([...letters].filter(([letter]) => !have.has(letter.codePointAt(0)))));
            if (!part) continue;
            if (!families.has(title)) families.set(title, families.size);
            for (const code of part.codes) have.add(code);
            made.push({ family: families.get(title), main, file: `f${createHash('sha256').update(part.data).digest('hex').slice(0, 16)}.otf`, italic, bold, mono, letters: part.codes, data: part.data });
        }
    }
    const there = new Set(made.map(({ family }) => family));
    for (const run of runs) { const family = families.get(run.face); delete run.face; if (family && there.has(family)) run.face = family; }
    return made;
}

const nameOf = family => `"book-font${family ? `-${family}` : ''}"`;
/**
 * The style sheet that sets a document in its own fonts: `at` is the address of their files, `rest` the fonts for a letter they lack. What the book
 * sets in another typeface than its text stands in that one anywhere in `scope`; the text itself where the reader wants the book's own font (`chosen`).
 */
export function fontCss(fonts, { at, scope, chosen = scope, rest }) {
    if (!fonts?.length) return '';
    const faces = fonts.map(({ family, file, italic, bold, letters }) => `@font-face { font-family: ${nameOf(family)}; src: url("${at}/${file}"); font-style: ${italic ? 'italic' : 'normal'}; font-weight: ${bold ? 700 : 400}; unicode-range: ${letters.map(code => `U+${code.toString(16)}`).join(', ')}; }`);
    const own = [...new Map(fonts.map(font => [font.family, font]))].map(([family, { main, mono }]) => `${main ? chosen : scope}${family ? ` [data-face="${family}"]` : ''} { font-family: ${nameOf(family)}, ${mono ? 'monospace' : rest}; font-synthesis: none; }`);
    return [...faces, ...own].join('\n');
}
