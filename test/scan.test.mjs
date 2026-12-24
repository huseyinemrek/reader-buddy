// From what the models say of a page to a document: nothing that was read is lost, and page headers carry their tag.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lineSize, withReadings } from '../document/own.mjs';
import { buildScan, joinPages } from '../document/scan/build.mjs';
import { documentHtml } from '../document/html.mjs';
import { convertPdf } from '../document/convert.mjs';
import { openPdf } from '../document/pdf.mjs';
import { readingIn, writeReading } from '../document/scan/file.mjs';
import { makePdf } from './helpers.mjs';

const line = (text, x0, y0, more = {}) => { let at = x0; return { text, score: 0.99, box: [x0, y0, x0 + 10 * text.length, y0 + 20], words: text.split(' ').map(word => { const own = [at, y0, at + 10 * word.length, y0 + 20]; at = own[2] + 10; return { text: word, score: 0.99, box: own, lean: 0, stroke: 2, height: 15, ...more[word] }; }), ...(more.score && { score: more.score }) }; };
const region = (label, x0, y0, x1, y1) => ({ label, score: 0.9, box: [x0, y0, x1, y1] });

test('every reading is written, headers are tagged, and a sentence goes on over the page', () => {
    const pages = [
        { page: 1, width: 800, height: 1000, regions: [region('header', 0, 0, 800, 30), region('text', 0, 100, 800, 130), region('algorithm', 0, 200, 800, 260)], lines: [line('CHAPTER ONE', 100, 5), line('The process runs and', 100, 105, { process: { lean: 0.2 } }), line('int a;', 100, 205), line('b();', 140, 235), line('?', 500, 500, { score: 0.1 })] },
        { page: 2, width: 800, height: 1000, regions: [region('number', 700, 0, 800, 30), region('text', 0, 100, 800, 130)], lines: [line('12', 720, 5), line('waits again.', 100, 105)] }
    ];
    const { blocks, doubts } = buildScan([pages[0]]), html = documentHtml(blocks, { image: () => '' });
    assert.deepEqual(blocks.map(({ type }) => type), ['aside', 'paragraph', 'code', 'paragraph']);
    assert.match(html, /<p[^>]*class="aside \w+"[^>]*data-unspoken>CHAPTER ONE</u);
    assert.match(html, /The <i>process<\/i>|The<i> process<\/i>/u);
    assert.match(html, /<pre[^>]*>int a;\n {4}b\(\);/u);
    assert.match(html, />\?</u, 'an unsure reading is written too'); assert.deepEqual(doubts, [{ page: 1, text: '?', score: 0.1 }]);
    // Without the code and the lone sign between them, the paragraph goes on behind the number of the next page.
    const joined = joinPages(buildScan([{ ...pages[0], regions: pages[0].regions.slice(0, 2), lines: pages[0].lines.slice(0, 2) }, pages[1]]).blocks);
    assert.deepEqual(joined.map(({ type, inlines }) => [type, inlines.map(({ text }) => text).join('')]), [['aside', 'CHAPTER ONE'], ['paragraph', 'The process runs and waits again.'], ['aside', '12']]);
});

test('what repeats from page to page is known by its repeating, whatever the layout model calls it', () => {
    const pages = [1, 2, 3, 4].map(page => ({ page, width: 800, height: 1000, regions: [region('paragraph_title', 0, 0, 400, 30), region('text', 0, 100, 800, 130)], lines: [line(page < 3 ? 'ONE' : page < 4 ? 'TWO' : 'THREE', 100, 5), line(String(page + 40), 700, 5), line(`Sentence ${page} ends here.`, 100, 105), line('The foot', 100, 900)] }));
    const { blocks } = buildScan(pages), of = type => blocks.filter(block => block.type === type).map(({ inlines }) => inlines.map(({ text }) => text).join(''));
    assert.deepEqual(of('aside').sort(), ['41', '42', '43', '44', 'ONE', 'ONE', 'THREE', 'TWO', 'The foot', 'The foot', 'The foot', 'The foot'], 'also a head that stands on one page only: it is in the row of the page number');
    assert.deepEqual(blocks.filter(({ page, type }) => page === 1 && type === 'aside').map(({ align }) => align), ['left', 'right', 'left'], 'each at its own side');
    assert.deepEqual([of('paragraph').length, of('heading').length], [4, 0]);
});

test('a reading is kept in the PDF, found by any viewer, and the document is made of it', async () => {
    const reading = [{ page: 2, width: 1167, height: 1667, regions: [region('algorithm', 100, 100, 900, 260)], lines: [line('int lamp;', 100, 105), line('şu ışık;', 140, 205)] }], scale = 72 / 200;
    const kept = await writeReading(makePdf([[['Own words of page one.', 60, 540]], []]), reading, () => (x, y) => [x * scale, 600 - y * scale]), pdf = await openPdf(kept);
    assert.deepEqual(await readingIn(pdf), reading);
    const { items } = await (await pdf.getPage(2)).getTextContent(); await pdf.loadingTask.destroy();
    assert.equal(items.map(({ str }) => str).join('').replace(/\s+/gu, ' '), 'int lamp;şu ışık;');
    assert.ok(Math.abs(items[0].transform[4] - 36) < 1);
    const { document } = await convertPdf(kept, { figures: false });
    assert.deepEqual(document.blocks.map(({ type, page }) => [type, page]), [['paragraph', 1], ['code', 2]], 'a page with its own text stays as it is, the read one comes from the models');
    assert.equal(document.blocks[1].text, 'int lamp;\n    şu ışık;');
    // Read again: the new reading takes the place of the old one.
    const again = await openPdf(await writeReading(kept, [{ ...reading[0], lines: [] }], () => (x, y) => [x, y]));
    assert.deepEqual((await readingIn(again))[0].lines, []); await again.loadingTask.destroy();
});

test('a region called code whose words are all short does not break the page', () => {
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('algorithm', 0, 100, 800, 160)], lines: [line('a = b', 100, 105), line('c', 140, 135)] }]);
    assert.equal(blocks[0].text, 'a = b\n    c');
});

test('words stand as they are printed: down the page, or lying as the page lies; its head stays level', () => {
    const down = (text, x) => ({ ...line(text, x, 200), box: [x, 200, x + 30, 800], turned: true });
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('header', 100, 40, 400, 80), region('text', 500, 200, 530, 800), region('text', 600, 200, 630, 800)], lines: [line('head', 100, 50), down('second', 500), down('first', 600)] },
        { page: 2, turn: 3, width: 1000, height: 800, regions: [region('text', 100, 100, 700, 140)], lines: [line('lies', 100, 105)] }]);
    assert.deepEqual(blocks.map(({ way = '', inlines }) => [way, inlines[0].text]), [['', 'head'], ['down', 'first'], ['down', 'second'], ['lies-down', 'lies']]);
    assert.deepEqual([...documentHtml(blocks).matchAll(/<div class="([^"]+)"/gu)].map(([, name]) => name), ['way down', 'way lies-down']);
});

test('a picture reaches as far as the words printed in it', () => {
    const line = { text: 'Address', score: 1, box: [80, 300, 200, 330], words: [{ text: 'Address', score: 1, box: [80, 300, 200, 330], height: 21 }] };
    const { blocks: [{ type, box }] } = buildScan([{ page: 1, width: 1000, height: 1400, lines: [line], regions: [{ label: 'image', box: [120, 200, 600, 900], score: 1 }] }]);
    assert.equal(type, 'figure'); assert.ok(box.x0 <= 80 && box.x1 >= 600 && box.y0 <= 200 && box.y1 >= 900, JSON.stringify(box));
});

test('small kana beside a line go to the characters they stand at, however wide their box was drawn', () => {
    const line = (text, box, step) => ({ text, score: 1, turned: true, box, words: [...text].map((letter, i) => ({ text: letter, score: 1, box: [box[0], box[1] + i * step, box[2], box[1] + (i + 1) * step] })) });
    const made = withReadings([line('容易な道', [100, 100, 134, 232], 33), line('たやす', [128, 102, 153, 165], 21), line('そのみち', [60, 100, 94, 232], 33)].map(one => ({ ...one, size: lineSize(one) })));
    assert.deepEqual(made.map(({ text }) => text), ['容易な道', 'そのみち']); assert.equal(made[0].words[0].ruby, 'たやす');
});

test('the words of a picture stand unseen after its caption; a formula keeps them as its description', () => {
    const box = { x0: 0, y0: 0, x1: 100, y1: 100 }, html = documentHtml([{ id: 'b1', page: 1, start: true, type: 'figure', box, text: ['High Memory', 'a < b'], caption: [{ text: 'Fig. 5' }] }, { id: 'b2', page: 1, type: 'figure', kind: 'formula-picture', box, text: ['x = 1'] }], { image: ({ id }) => id });
    assert.match(html, /<figcaption>Fig\. 5<\/figcaption><span class="said">\nHigh Memory\na &lt; b<\/span><\/figure>/u);
    assert.match(html, /alt="x = 1"/u); assert.equal(html.match(/class="said"/gu).length, 1);
});
