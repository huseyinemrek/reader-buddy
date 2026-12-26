// A PDF's own words as a document: what they are is told from their places, sizes, fonts and the lines drawn around them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { convertPdf } from '../document/convert.mjs';
import { toEpub } from '../document/epub.mjs';
import { documentHtml } from '../document/html.mjs';
import { readLigatures } from '../document/own.mjs';
import { findRegions } from '../document/regions.mjs';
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
    assert.match(html, /grid-template-columns: minmax\(min-content, [\d.]+fr\) minmax\(min-content, [\d.]+fr\) minmax\(min-content, [\d.]+fr\)/u);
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

test('a sign for several letters is read by the words of the book and by its width; what stays open stays as it is', () => {
    const roman = { title: 'Roman', widths: new Map([...'abcdefghijklmnopqrstuvwxyzTW'].map(letter => [letter, 'il'.includes(letter) ? 300 : 500])) };
    const signs = { title: 'Lig', widths: new Map([['`', 960], ['x', 1000]]) };
    const line = (...words) => ({ text: words.map(([text]) => text).join(''), words: words.map(([text, ligature]) => ({ text, ligature, face: ligature ? signs : roman })) });
    const read = ['e night', 'at was', 'ey said'].map(rest => line(['`', true], [rest])), open = line(['a'], ['x', true], ['b']);
    readLigatures([{ lines: [...read, open, line(['whole vampire that they once the end'])] }], [{ title: 'accb and addb' }]);
    assert.deepEqual(read.map(({ text }) => text), ['The night', 'That was', 'They said']);
    assert.equal(open.text, 'axb', 'two readings, neither better');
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
    assert.ok(Math.abs(blocks[1].indent - 18 / 11) < 0.3, `indent ${blocks[1].indent}`); assert.equal(blocks[0].indent, undefined);
    assert.match(documentHtml(blocks, { image: () => '' }), /text-indent: 1\.\d+em/u);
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
    assert.match(html, /style="width: 100%;/u);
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

test('a small mark drawn before a line is its bullet, and a picture has the width it is printed in', async () => {
    const words = ['First thing to do', 'Second thing to do'].map((text, i) => ({ text, size: 20, box: [100, 100 + 40 * i, 300, 120 + 40 * i], words: text.split(' ').map((word, n) => ({ text: word, size: 20, box: [100 + 50 * n, 100 + 40 * i, 145 + 50 * n, 120 + 40 * i] })) }));
    const page = { width: 800, height: 1000, lines: words, painted: { images: [[100, 300, 400, 500]], strokes: [[80, 106, 88, 114], [80, 146, 88, 154]] } };
    findRegions([page]);
    assert.deepEqual(page.lines.map(({ text }) => text), ['• First thing to do', '• Second thing to do']);
    assert.deepEqual(page.regions.map(({ label }) => label).filter(label => label === 'image'), ['image']);
});

test('letters that are drawn as shapes over unseen words are those words, and a drawing beside them stays a picture', () => {
    const lines = ['These are the first words of it', 'and these are the words after them'].map((text, i) => ({ text, size: 20, box: [100, 100 + 24 * i, 420, 120 + 24 * i], words: text.split(' ').map((word, n) => ({ text: word, size: 20, box: [100 + 45 * n, 100 + 24 * i, 140 + 45 * n, 120 + 24 * i] })) }));
    const letters = lines.flatMap(({ words }) => words.flatMap(({ box: [x, y] }) => [0, 13, 26].map(d => [x + d, y + 3, x + d + 11, y + 17])));
    const drawing = [[100, 400, 200, 500], [200, 450, 300, 452], [300, 400, 400, 500], [340, 500, 342, 600], [300, 600, 400, 700]];
    const page = { width: 800, height: 1000, lines, painted: { images: [], strokes: [...letters, ...drawing], unseen: true } };
    findRegions([page]);
    assert.deepEqual(page.regions.filter(({ label }) => label === 'image').map(({ box }) => box), [[100, 400, 400, 700]]);
});

test('framed or row-shaded code stays text while small circle-and-arrow or box-and-connector diagrams stay pictures', async () => {
    const makeLine = (text, x0, y0, x1 = x0 + 200) => ({ text, size: 20, box: [x0, y0, x1, y0 + 20], words: [{ text, size: 20, box: [x0, y0, x1, y0 + 20] }] });
    // 1) Multi-segment framed code box + shaded row bands (10 strokes on perimeter + full-width filled row bands)
    const codeLines = ['#include <unistd.h>', 'int pipe(int *fd);', 'return 0;'].map((t, i) => makeLine(t, 110, 110 + 28 * i, 460));
    const frameBorder = [
        [100, 100, 500, 102], [100, 200, 500, 202],
        [100, 100, 102, 134], [100, 134, 102, 168], [100, 168, 102, 202],
        [498, 100, 500, 134], [498, 134, 500, 168], [498, 168, 500, 202],
        Object.assign([100, 102, 500, 134], { filled: true }),
        Object.assign([100, 134, 500, 168], { filled: true }),
        Object.assign([100, 168, 500, 200], { filled: true })
    ];
    // 2) Small circle-and-arrow diagram (only 3 strokes, 2 labels, curved circles + arrow)
    const circleLines = [makeLine('P1', 120, 340, 150), makeLine('P2', 330, 340, 360), makeLine('send', 220, 315, 260)];
    const circleDiagram = [
        Object.assign([100, 310, 180, 390], { shaped: true }),
        Object.assign([310, 310, 390, 390], { shaped: true }),
        [180, 350, 310, 351]
    ];
    // 3) Straight boxes with straight connectors between them (no curves, but unclosed top gaps -> diagram, not table grid)
    const boxLines = [makeLine('A', 120, 530, 140), makeLine('B', 270, 530, 290), makeLine('C', 420, 530, 440)];
    const boxDiagram = [[100, 500, 180, 570], [180, 535, 250, 536], [250, 500, 330, 570], [330, 535, 400, 536], [400, 500, 480, 570]];
    const page = { width: 800, height: 1000, lines: [...codeLines, ...circleLines, ...boxLines], painted: { images: [], strokes: [...frameBorder, ...circleDiagram, ...boxDiagram] } };
    findRegions([page]);
    const images = page.regions.filter(({ label }) => label === 'image');
    const grids = page.regions.filter(({ label }) => label === 'grid');
    assert.equal(grids.length, 0, 'diagrams must not turn into tables');
    assert.equal(images.length, 2, 'both small diagrams stay pictures while framed code stays text');
    assert.ok(page.regions.some(({ label, lines }) => label === 'text' && lines?.some(({ text }) => text.includes('#include'))));

    // End-to-end PDF with pdf-lib: two circles + diagonal arrow must stay a figure, framed code beside it must stay text
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Courier), p = pdf.addPage([500, 600]);
    p.drawCircle({ x: 100, y: 450, size: 28, borderWidth: 1 });
    p.drawCircle({ x: 240, y: 450, size: 28, borderWidth: 1 });
    p.drawLine({ start: { x: 128, y: 450 }, end: { x: 212, y: 450 }, thickness: 1 });
    p.drawLine({ start: { x: 204, y: 455 }, end: { x: 212, y: 450 }, thickness: 1 });
    p.drawText('P1', { x: 92, y: 446, size: 11, font });
    p.drawText('P2', { x: 232, y: 446, size: 11, font });
    p.drawText('send', { x: 155, y: 458, size: 10, font });
    // Framed code built from separate edge segments
    for (const [x1, y1, x2, y2] of [[60, 300, 400, 300], [60, 220, 400, 220], [60, 300, 60, 260], [60, 260, 60, 220], [400, 300, 400, 260], [400, 260, 400, 220]]) p.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 1 });
    p.drawText('#include <unistd.h>', { x: 70, y: 278, size: 11, font });
    p.drawText('int pipe(int *fd);', { x: 70, y: 258, size: 11, font });
    p.drawText('return 0;', { x: 70, y: 238, size: 11, font });
    const { document: { blocks } } = await convertPdf(await pdf.save(), { figures: false });
    assert.equal(blocks.filter(({ type }) => type === 'figure').length, 1);
    assert.equal(blocks.filter(({ type }) => type === 'table').length, 0);
    assert.ok(blocks.some(block => block.type === 'code' && text(block).includes('int pipe(int *fd);')));
});

test('numbered notes with a hanging margin stay whole, and the next number begins the next note', () => {
    const line = (text, x0, y0, second) => ({ text, size: 20, box: [x0, y0, x0 + 600 - (x0 - 100), y0 + 20], words: text.split(' ').map((word, i) => ({ text: word, size: 20, box: [i ? second + 60 * (i - 1) : x0, y0, (i ? second + 60 * (i - 1) : x0) + 50, y0 + 20] })) });
    const page = { width: 800, height: 1000, painted: { images: [], strokes: [] }, lines: [line('3 See the long book that he wrote', 100, 100, 130), line('and what it says of the matter', 130, 124, 190), line('4 See the other book as well now', 100, 148, 130), line('5 And this one', 100, 172, 130)] };
    findRegions([page]);
    assert.deepEqual(page.regions.map(({ lines }) => lines.length), [2, 1, 1]);
});

test('a dash inside a sentence and dots before a word begin nothing new', () => {
    const line = (text, y0) => ({ text, size: 20, box: [100, y0, 700, y0 + 20], words: text.split(' ').map((word, i, all) => ({ text: word, size: 20, box: [100 + i * 600 / all.length, y0, 100 + (i + 0.9) * 600 / all.length, y0 + 20] })) });
    const page = { width: 800, height: 1000, painted: { images: [], strokes: [] }, lines: [line('Unable to exist in the presence of matter . . . we', 100), line('often fail to recognise what these concepts of time', 124), line('– past, present and future – are to those who live', 148), line('and work in the city through all the days of the year', 172)] };
    findRegions([page]);
    assert.deepEqual(page.regions.map(({ label, lines }) => [label, lines.length]), [['text', 4]]);
});

test('centred lines stay lines, also where two begin at the same place by chance', async () => {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.TimesRoman), page = pdf.addPage([420, 600]), said = ['Appendix 202', 'Websites and Media 228', 'Acknowledgements 2290', 'Photo Acknowledgements 231', 'Index 232'];
    said.forEach((line, i) => page.drawText(line, { x: 210 - font.widthOfTextAtSize(line, 11) / 2, y: 500 - 15 * i, size: 11, font }));
    const { document: { blocks } } = await convertPdf(await pdf.save(), { figures: false });
    assert.deepEqual(blocks.map(block => [text(block), block.align]), said.map(line => [line, 'center']));
});

test('a title is centred though the notes around it begin where it does; an indented line that fills its row is not', async () => {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.TimesRoman), page = pdf.addPage([420, 600]), width = (line, size) => font.widthOfTextAtSize(line, size);
    const title = 'From Myth to Reality', x = 210 - width(title, 14) / 2, full = 'A line that fills the whole width of its page from one side to the other.', left = 210 - width(full, 11) / 2;
    page.drawText('An indented line that fills its row to the very end of the text, not', { x: 390 - left - width('An indented line that fills its row to the very end of the text, not', 11) + 30, y: 540, size: 11, font });
    for (const y of [500, 485, 470]) page.drawText(full, { x: left, y, size: 11, font });
    page.drawText(title, { x, y: 420, size: 14, font });
    page.drawText('hanging', { x, y: 380, size: 11, font });
    const { document: { blocks } } = await convertPdf(await pdf.save(), { figures: false });
    assert.equal(blocks.find(block => text(block) === title).align, 'center');
    assert.notEqual(blocks.find(block => text(block).startsWith('An indented')).align, 'center');
});

test('underlined text inside a page background stays text, distinct link lines stay separate, and angled labels inside a box stay a picture', () => {
    const mk = (text, x0, y0, x1, extra = {}) => ({ text, size: 20, box: [x0, y0, x1, y0 + 20], words: text.split(' ').map((word, i, all) => ({ text: word, size: 20, box: [x0 + i * (x1 - x0) / all.length, y0, x0 + (i + 0.9) * (x1 - x0) / all.length, y0 + 20], ...extra })) });
    // 1) Page background + thin link underlines stay text, and distinct link lines stay separate
    const linkPage = {
        width: 800, height: 1000,
        lines: [
            mk('Copyright notice here', 100, 100, 320),
            mk('example.com', 100, 130, 220, { href: 'https://example.com/' }),
            mk('Chapter One', 100, 200, 220, { linkPage: 5 }),
            mk('Chapter Two', 100, 226, 220, { linkPage: 12 }),
            mk('Chapter Three', 100, 252, 235, { linkPage: 19 })
        ],
        painted: { images: [], strokes: [Object.assign([90, 90, 700, 800], { filled: true }), Object.assign([100, 150, 220, 152], { filled: true })] }
    };
    findRegions([linkPage]);
    assert.equal(linkPage.regions.filter(({ label }) => label === 'image').length, 0);
    assert.deepEqual(linkPage.regions.map(({ lines }) => lines.map(l => l.text).join(' ')), ['Copyright notice here', 'example.com', 'Chapter One', 'Chapter Two', 'Chapter Three']);

    // 2) Single-row left/right header stays two separate regions instead of merging into one paragraph
    const headPage = {
        width: 800, height: 1000,
        lines: [mk('Chapter 1', 80, 60, 210), mk('Book Title 1', 540, 60, 720)],
        painted: { images: [], strokes: [] }
    };
    findRegions([headPage]);
    assert.deepEqual(headPage.regions.map(({ lines }) => lines.map(l => l.text).join(' ')), ['Chapter 1', 'Book Title 1']);

    // 3) Box containing angled labels (e.g. a map) stays a figure rather than a plain text frame
    const mapPage = {
        width: 800, height: 1000,
        lines: [
            mk('North', 150, 220, 220),
            { ...mk('Tokyo', 300, 340, 380), turn: -0.5, turned: true }
        ],
        painted: { images: [], strokes: [Object.assign([120, 200, 600, 500], { filled: true }), [120, 200, 600, 500]] }
    };
    findRegions([mapPage]);
    assert.equal(mapPage.regions.filter(({ label }) => label === 'image').length, 1);
});
