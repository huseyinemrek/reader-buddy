// A PDF's own words as a document: what they are is told from their places, sizes, fonts and the lines drawn around them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { convertPdf } from '../document/convert.mjs';
import { toEpub } from '../document/epub.mjs';
import { documentHtml } from '../document/html.mjs';
import { readLigatures } from '../document/own.mjs';
import { joinPages } from '../document/scan/build.mjs';
import { readEpub } from '../server/services/epub.mjs';
import { makePdf } from './helpers.mjs';

const text = block => (block.inlines || []).map(run => run.text).join(''), made = async pages => (await convertPdf(makePdf(pages), { figures: false })).document;
/** Lines of a paragraph, 14 points under each other. */
const lines = (words, x, y) => words.map((line, i) => [line, x, y - 14 * i]);

test('a line that had room for the next word ends its paragraph, a full one goes on', async () => {
    const { blocks } = await made([[...lines(['The river runs behind the old mill and turns', 'the wheel by night.', 'Nobody has seen the miller since the winter', 'and the wheel turns on.'], 60, 500)]]);
    assert.deepEqual(blocks.map(({ type }) => type), ['paragraph', 'paragraph']);
    assert.equal(text(blocks[0]), 'The river runs behind the old mill and turns the wheel by night.');
});

test('words side by side in several rows are a table, and stay in their columns', async () => {
    const { blocks } = await made([[['r0', 60, 500], ['result', 160, 500], ['r13', 60, 486], ['stack pointer', 160, 486], ['r14', 60, 472], ['return address', 160, 472]]]);
    assert.deepEqual(blocks.map(({ type }) => type), ['table']);
    assert.deepEqual(blocks[0].rows.map(row => row.map(cell => cell.map(run => run.text).join(''))), [['r0', 'result'], ['r13', 'stack pointer'], ['r14', 'return address']]);
});

test('every page keeps its own words and begins anew; a book without pages has the broken word whole', async () => {
    const { blocks } = await made([lines(['A sentence that reaches the end of its page and is bro-'], 60, 500), lines(['ken there goes on.'], 60, 500)]);
    assert.deepEqual(blocks.map(block => [block.page, block.start, text(block)]), [[1, true, 'A sentence that reaches the end of its page and is bro-'], [2, true, 'ken there goes on.']]);
    assert.deepEqual(joinPages(blocks).map(text), ['A sentence that reaches the end of its page and is broken there goes on.']);
});

test('large letters are a title, and the contents name it', async () => {
    const { blocks, contents } = await made([[['The Mill', 60, 540, 24], ...lines(['The river runs behind the old mill and turns', 'the wheel by night.'], 60, 480)]]);
    assert.deepEqual(blocks.map(({ type }) => type), ['heading', 'paragraph']);
    assert.ok(blocks[0].size > 1.5); assert.deepEqual(contents.map(({ title }) => title), ['The Mill']);
});

test('a page without a word is shown as it is printed', async () => {
    const { blocks } = await made([[]]);
    assert.deepEqual(blocks.map(({ type }) => type), ['figure']);
});

test('two independent columns stay in column reading order and render as responsive columns', async () => {
    const document = await made([[
        ['Alpha entry 12', 60, 500], ['sub-entry 14', 76, 486], ['Beta entry 20', 60, 472], ['Gamma entry 31', 60, 320],
        ['Delta entry 45', 220, 500], ['Epsilon entry 52', 220, 486]
    ]]);
    const { blocks } = document;
    assert.deepEqual(blocks.map(block => [block.column, text(block)]), [
        [1, 'Alpha entry 12'], [1, 'sub-entry 14'], [1, 'Beta entry 20'], [1, 'Gamma entry 31'],
        [2, 'Delta entry 45'], [2, 'Epsilon entry 52']
    ]);
    assert.ok(blocks[1].left > 0);
    assert.ok(blocks[3].space > blocks[1].space);
    const html = documentHtml(JSON.parse(JSON.stringify(blocks)), { image: () => '' });
    assert.equal(html.match(/<div class="columns"/gu)?.length, 1);
    assert.equal(html.match(/<div class="column" /gu)?.length, 2);
    assert.match(html, /grid-template-columns: minmax\(0, [\d.]+fr\) minmax\(0, [\d.]+fr\) minmax\(0, [\d.]+fr\)/u);
    document.contents = [{ title: 'Delta entry 45', level: 1, page: 1, block: blocks[4].id }];
    const epub = readEpub(toEpub({ document, images: new Map() }, { id: 'urn:test:columns' }));
    assert.match(epub.text(epub.chapters[1]), /grid-column: 3[^>]+>\s*<p[^>]+>Delta entry 45/u);
});

test('centred entries with similar widths stay on their own lines with the printed spacing', async () => {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.TimesRoman);
    const page = pdf.addPage([420, 600]);
    const entries = [['Contents', 540, 20], ['A long chapter title and its page 12', 500, 11], ['First topic 24', 486, 11], ['Next topic 28', 472, 11], ['Index 55', 444, 11]];
    for (const [text, y, size] of entries) {
        const x = (page.getWidth() - font.widthOfTextAtSize(text, size)) / 2;
        page.drawText(text, { x, y, size, font });
    }
    const { document: { blocks } } = await convertPdf(await pdf.save(), { figures: false });
    assert.deepEqual(blocks.map(block => [text(block), block.align]), entries.map(([text]) => [text, 'center']));
    assert.ok(blocks.at(-1).space > blocks.at(-2).space);
    assert.match(documentHtml(blocks, { image: () => '' }), /line-height: [0-9.]+em/u);
});

test('centred lines are ordered top to bottom and centred even when the heading is painted last', async () => {
    const { blocks } = await made([[
        ['Short line', 228.5, 472],
        ['A much longer line across the middle', 167.5, 486],
        ['Contents', 214.4, 520, 20]
    ]]);
    assert.deepEqual(blocks.map(block => [block.type, block.align, text(block)]), [
        ['heading', 'center', 'Contents'],
        ['paragraph', 'center', 'A much longer line across the middle'],
        ['paragraph', 'center', 'Short line']
    ]);
});

test('readLigatures expands a ligature glyph only when the outline names it uniquely', () => {
    const makeLine = (prefix, glyph, suffix, ligature = true) => ({
        text: `${prefix}${glyph}${suffix}`,
        words: [
            { text: prefix, ligature: false, font: 'F1' },
            { text: glyph, ligature, font: 'FLig' },
            { text: suffix, ligature: false, font: 'F1' }
        ]
    });
    const unique = makeLine('', 'T', 'e Vampire');
    const ambiguous = makeLine('a', 'x', 'b');
    readLigatures([{ lines: [unique, ambiguous] }], [
        { title: '1 The Vampire in Prehistory' },
        { title: 'a1b and a2b' }
    ]);
    assert.equal(unique.text, 'The Vampire');
    assert.equal(ambiguous.text, 'axb');
});

test('a centred epigraph band above flowing prose keeps prose reflowable and centres only the epigraph', async () => {
    const { blocks } = await made([[
        ['Introduction', 160.56, 540, 20],
        ['First centred epigraph line here', 141.2665, 500],
        ['Shorter line', 184.183, 486],
        ...lines(['The river runs behind the old mill and turns all night', 'and sleeps quietly.'], 94.7255, 440)
    ]]);
    assert.deepEqual(blocks.map(block => [block.type, block.align || null]), [
        ['heading', 'center'],
        ['paragraph', 'center'],
        ['paragraph', 'center'],
        ['paragraph', null]
    ]);
    assert.equal(text(blocks[3]), 'The river runs behind the old mill and turns all night and sleeps quietly.');
});

test('multi-column prose keeps proportional columns and measures indents from each column edge', async () => {
    const { blocks } = await made([[
        ...lines(['A full-width abstract spans across both columns of the paper above.'], 60, 560),
        ...lines(['Left column prose runs down', 'the first half of the page.'], 60, 500),
        ...lines(['Right column prose starts at', 'its own margin and extends'], 260, 500),
        ...lines(['below the left column without', 'picking up a page-wide indent.'], 260, 440)
    ]]);
    const rightBlocks = blocks.filter(block => text(block).includes('Right column') || text(block).includes('below the left'));
    assert.equal(rightBlocks.length, 2);
    assert.deepEqual(rightBlocks.map(block => [block.column, block.left]), [[2, undefined], [2, undefined]]);
    const html = documentHtml(JSON.parse(JSON.stringify(blocks)), { image: () => '' });
    assert.equal(html.match(/<div class="columns"/gu)?.length, 1);
    assert.equal(html.match(/<div class="column" /gu)?.length, 2);
});

test('a first-line indented paragraph after a nearly full line stays whole', async () => {
    const { blocks } = await made([[
        ['First paragraph runs to the margin and ends near the right', 60, 500],
        ['edge of the line so the next paragraph begins below it.', 60, 486],
        ['Second paragraph starts with an ordinary first-line', 78, 472],
        ['indent and returns to the margin on its second line.', 60, 458]
    ]]);
    assert.equal(blocks.length, 2);
    assert.match(text(blocks[1]), /^Second paragraph starts with an ordinary first-line indent and returns/u);
});

test('a figure beside a multi-line caption stays side by side in proportional columns', async () => {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.TimesRoman), italic = await pdf.embedFont(StandardFonts.TimesRomanItalic);
    const page = pdf.addPage([400, 600]);
    // Drawn rectangle acting as a picture on the left (x: 40..240, y: 260..540 in PDF coords)
    page.drawRectangle({ x: 40, y: 260, width: 200, height: 280, borderWidth: 1 });
    // Narrow ragged-right caption beside the picture (x: 256..330)
    page.drawText('A poster', { x: 256, y: 528, size: 9, font });
    page.drawText('of ', { x: 256, y: 516, size: 9, font });
    page.drawText('Buffy the', { x: 266, y: 516, size: 9, font: italic });
    page.drawText('Vampire Slayer,', { x: 256, y: 504, size: 9, font: italic });
    page.drawText('the hit show.', { x: 256, y: 492, size: 9, font });
    // Body prose below the picture and caption
    page.drawText('Although the majority of people believe this story to be purely fictional', { x: 40, y: 210, size: 11, font });
    page.drawText('there are still accounts that describe it across several centuries.', { x: 40, y: 194, size: 11, font });
    const { document: { blocks } } = await convertPdf(await pdf.save(), { figures: false });
    const [fig, caption, prose] = blocks;
    assert.equal(fig.type, 'figure');
    assert.equal(caption.type, 'paragraph');
    assert.equal(text(caption), 'A poster of Buffy the Vampire Slayer, the hit show.');
    assert.equal(fig.colGroup, caption.colGroup);
    assert.deepEqual([fig.column, caption.column], [1, 2]);
    assert.equal(prose.colGroup, undefined);
    const html = documentHtml(blocks, { image: ({ id }) => `/img/${id}` });
    assert.equal(html.match(/<div class="columns"/gu)?.length, 1);
    assert.match(html, /style="width: 100%"/u);
});

test('a centred subheading above a full-width justified paragraph does not centre the first line of prose', async () => {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.TimesRoman);
    const page = pdf.addPage([400, 600]);
    const head = 'THE LAMIAE OF ROME AND GREECE';
    const l1 = 'In the story of the philosopher Apollonius of Tyana (c. ad 40–';
    const l2 = 'c. 120), we hear that this fine bride is one of the';
    const w1 = font.widthOfTextAtSize(l1, 10.5), x0 = (400 - w1) / 2;
    page.drawText(head, { x: (400 - font.widthOfTextAtSize(head, 11.5)) / 2, y: 500, size: 11.5, font });
    page.drawText(l1, { x: x0, y: 478, size: 10.5, font });
    page.drawText(l2, { x: x0, y: 464, size: 10.5, font });
    const { document: { blocks } } = await convertPdf(await pdf.save(), { figures: false });
    assert.deepEqual(blocks.map(block => [block.align || null, text(block).slice(0, 12)]), [
        ['center', 'THE LAMIAE O'],
        [null, 'In the story']
    ]);
    assert.match(text(blocks[1]), /Apollonius.*fine bride/u);
});
