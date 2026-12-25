// The fonts a PDF carries, set again in the text beside it and in its EPUB.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { documentHtml } from '../document/html.mjs';
import { fontCss, fontFile, fontsOf } from '../document/fonts.mjs';

const data = fs.readFileSync(createRequire(import.meta.url).resolve('katex/dist/fonts/KaTeX_Main-Regular.ttf'));
const letters = text => new Map([...text].map(letter => [letter, letter]));

test('a font gets its letters at their own places, and keeps no others', () => {
    // PDF.js keeps "a" and "b" of this font where the file has "x" and "y".
    const { data: made, codes } = fontFile(data, new Map([['b', 'y'], ['a', 'x'], ['c', '\ue123']]));
    assert.deepEqual(codes, [97, 98]);
    assert.equal(fontFile(made, letters('xyc')), null);
    assert.deepEqual(fontFile(made, letters('ab')).codes, [97, 98]);
    let total = 0;
    for (let at = 0; at < made.length; at += 4) total = (total + made.readUInt32BE(at)) >>> 0;
    assert.equal(total, 0xb1b0afba);   // what the checksums of a sound font add up to
});

test('a chosen font replaces that of the text; what the book sets in another one stays in that', () => {
    const font = (title, text, more = {}) => ({ title, data, letters: letters(text), italic: false, bold: false, ...more });
    const used = new Map([['f1', font('Serif-Roman', 'abc')], ['f2', font('Serif-Roman', 'ab')], ['f3', font('Serif-Italic', 'abc', { italic: true })], ['f4', font('CMTI10', 'abc', { italic: true })], ['f5', font('Title-Regular', 'abc')], ['f6', font('Unused', 'abc')]]);
    const run = (text, face, more) => ({ text, face, ...more }), italic = { italic: true };
    const blocks = [{ id: 'b1', page: 1, type: 'heading', level: 1, inlines: [run('abc', 'Title-Regular')] }, { id: 'b2', page: 1, type: 'paragraph', inlines: [run('a long text abc', 'Serif-Roman'), run('ab', 'Serif-Italic', italic), run('ab', 'CMTI10', italic)] }];
    const fonts = fontsOf(blocks, used), [title, ...text] = blocks.flatMap(({ inlines }) => inlines.map(({ face }) => face));
    assert.deepEqual(fonts.map(({ family, main }) => [family, main]), [[0, true], [1, true], [2, true], [3, false]]);   // a second part without a letter of its own is left out
    assert.deepEqual([title, ...text], [3, undefined, 1, 2]);
    const css = fontCss(fonts, { at: '/x', scope: '.document', chosen: '.own .document', rest: 'serif' });
    assert.match(css, /^\.document \[data-face="3"\] \{/mu);
    assert.match(css, /^\.own \.document \{ font-family: "book-font"/mu);
    assert.match(css, /^\.own \.document \[data-face="1"\]/mu);
    assert.match(documentHtml(blocks, {}), /<h1[^>]*><span data-face="3">abc<\/span>/u);
});

test('the pages of an EPUB are XML: no attribute goes without a value', () => {
    const html = documentHtml([{ id: 'b1', page: 1, type: 'aside', align: 'center', inlines: [{ text: '12' }] }], {});
    assert.doesNotMatch(html.replace(/"[^"]*"/gu, '""'), /<[^>]*\s[\w-]+(?=[\s>])/u);
});
