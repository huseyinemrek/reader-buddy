// From what the models say of a page to a document: nothing that was read is lost, and page headers carry their tag.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { lineSize, withReadings } from '../document/own.mjs';
import { buildScan, latexOf, joinPages } from '../document/scan/build.mjs';
import { binds, documentHtml } from '../document/html.mjs';
import { convertPdf } from '../document/convert.mjs';
import { openPdf } from '../document/pdf.mjs';
import { readingIn, writeReading } from '../document/scan/file.mjs';
import { PYTHON, hasPython } from '../document/scan/reader.mjs';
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
    assert.match(html, /<p[^>]*class="aside \w+"[^>]*data-unspoken="">CHAPTER ONE</u);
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
    assert.equal(document.blocks[1].inlines.map(({ text }) => text).join(''), 'int lamp;\n    şu ışık;');
    // Both pages were read, though the first had words: it keeps them when the PDF from before is given too.
    const own = makePdf([[['Own words of page one.', 60, 540]], []]), both = await writeReading(own, [{ ...reading[0], page: 1, lines: [line('Read words.', 100, 105)] }, ...reading], () => (x, y) => [x * scale, 600 - y * scale]);
    const first = async before => (await convertPdf(both, { own: before, figures: false })).document.blocks.map(({ page, inlines }) => [page, inlines.map(({ text }) => text).join('')]);
    assert.deepEqual(await first(own), [[1, 'Own words of page one.'], [2, 'int lamp;\n    şu ışık;']]);
    assert.deepEqual((await first(null))[0], [1, 'Read words.']);
    // Somebody's note on a scan is not the text of the page.
    const noted = makePdf([[['ok?', 60, 540]], []]), over = await writeReading(noted, [{ ...reading[0], page: 1 }], () => (x, y) => [x * scale, 600 - y * scale]);
    assert.match((await convertPdf(over, { own: noted, figures: false })).document.blocks.map(({ inlines }) => inlines?.map(({ text }) => text).join('')).join(''), /int lamp;/u);
    // Read again: the new reading takes the place of the old one.
    const again = await openPdf(await writeReading(kept, [{ ...reading[0], lines: [] }], () => (x, y) => [x, y]));
    assert.deepEqual((await readingIn(again))[0].lines, []); await again.loadingTask.destroy();
});

test('a region called code whose words are all short does not break the page', () => {
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('algorithm', 0, 100, 800, 160)], lines: [line('a = b', 100, 105), line('c', 140, 135)] }]);
    assert.equal(blocks[0].inlines.map(({ text }) => text).join(''), 'a = b\n    c');
});

test('a formula that was read stands in its sentence or by itself with its number; one that cannot be drawn stays as printed, and one that says no more than surer words is text', () => {
    const formula = (latex, sure, inline, ...box) => ({ ...region('formula', ...box), latex, sure, ...(inline && { inline }) });
    const page = { page: 1, width: 800, height: 1000, regions: [region('text', 0, 100, 800, 130), formula('v_{\\pi}', 0.99, true, 170, 104, 195, 126), formula('E = mc^2', 0.99, false, 200, 200, 500, 240), region('formula_number', 700, 205, 760, 235), formula('\\aleph', 0.6, false, 200, 300, 500, 340), formula('\\nothing { x', 0.99, false, 200, 400, 500, 440)], lines: [line('We call vπ, the value', 90, 105), line('E = mc2', 200, 210), line('(3.1)', 700, 210), line('what', 200, 310), line('x', 200, 410)] };
    const { blocks } = buildScan([page]), html = documentHtml(blocks, { image: () => 'x.png' });
    assert.deepEqual(blocks.map(({ type }) => type), ['paragraph', 'formula', 'paragraph', 'figure']);
    assert.match(html, /We call <span class="katex"><math.*?v_\{\\pi\}<\/annotation>.*?<\/span>, the value/u, 'its comma stays in the sentence');
    assert.equal(blocks[1].label, '(3.1)');
    const limit = documentHtml([{ id: 'b1', page: 1, type: 'formula', latex: '\\underset{a}{\\operatorname*{max}} x' }], { image: () => '' });
    assert.doesNotMatch(limit, /<m[io][^>]*><[a-z]/u, 'nothing stands inside what holds letters only'); assert.match(limit, /<munder><mrow><mi[^>]*>max<\/mi><mo>.<\/mo><\/mrow><mi>a<\/mi><\/munder>/u);
});

test('a formula says what words cannot, and is drawn as it is printed', () => {
    const { raw } = String, says = [raw`v _ { * }`, raw`\mathsf { A } ^ { \prime }`, raw`\overline { A B }`, raw`\hat{y} = x`, raw`\mathcal S \to \mathbb R`, raw`r _ { \texttt { w a i t } }`, raw`\mathrm{loss}_{val}`];
    const none = ['x + y', raw`\mathrm { s t a t e ^ { \prime } s }`, raw`\underset { \odot } { \mathrm { o u t - s a y , } }`, raw`\dddot { 1 2 . 6 }`, raw`\mathrm { w a i t } \left( \frac { } { } \right)`, raw`\mathbb { I P C \_ } \mathbb { E X C L }`, raw`\mathbf { E } \breve { \mathbf { g } } \mathbf { i k }`];
    assert.deepEqual([says.filter(latex => !binds(latex)), none.filter(binds)], [[], []]);
    assert.equal(latexOf({ latex: raw`\aligned a \endaligned` }), raw`\begin{aligned} a \end{aligned}`);
    assert.equal(latexOf({ latex: raw`= \mathop { \max } _ { a } x` }), raw`= \mathop { \max }\limits _ { a } x`);
    assert.equal(latexOf({ latex: raw`x _ { \texttt { w a i t ~ o n } }`, inline: true }), raw`x _ { \texttt {wait~on} }`);
    const { blocks: [{ inlines }] } = buildScan([{ page: 1, width: 800, height: 1000, lines: [line('a function to R: so', 100, 100)], regions: [region('text', 0, 90, 800, 130), { ...region('formula', 230, 98, 262, 124), latex: raw`\mathbb { R } \mathrm { : }`, sure: 0.99, inline: true }] }]);
    assert.equal(inlines.map(({ text }) => text).join(''), 'a function to R: so', 'its colon stands once');
    const between = (gap, x) => buildScan([{ page: 1, width: 800, height: 1000, lines: [{ text: 'let be so', score: 1, box: [100, 100, 330 + gap, 122], words: [['let', 100, 150], ['be', 150 + gap, 190 + gap], ['so', 210 + gap, 330 + gap]].map(([text, from, to]) => ({ text, score: 1, box: [from, 100, to, 122], height: 14 })) }], regions: [region('text', 0, 90, 800, 130), { ...region('formula', x, 98, x + 10, 124), latex: 'v _ { 1 }', sure: 0.9, inline: true }] }]).blocks[0].inlines.some(({ latex }) => latex);
    assert.deepEqual([between(50, 170), between(20, 155)], [true, false], 'a sign nobody read leaves a gap wider than a space');
    const drawn = latex => documentHtml([{ id: 'b1', page: 1, type: 'formula', latex }], { image: () => '' });
    const lines = drawn(raw`\begin{aligned} G & = \mathbb E [ S \! = \! s ^ { \prime } ] \\ & = \mathcal S \end{aligned}`);
    assert.match(lines, /𝔼.*𝒮/su, 'browsers know no face of a letter by its name'); assert.match(lines, /<mtd style="text-align: right;.*?<mtd style="text-align: left;/u, 'the lines stand under each other');
    assert.doesNotMatch(lines, /\u2063/u, 'a step back is none on'); assert.match(lines, /<mi>s<\/mi><mo[^>]*>′<\/mo>/u);
});

test('program text keeps the colour and weight it is printed in', () => {
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('algorithm', 0, 100, 800, 160), region('text', 0, 200, 800, 300)], lines: [line('return NULL;', 100, 105, { return: { colour: [0, 0, 220], bold: true } }), ...[205, 235, 265].map(y => line('plain words here', 100, y, { plain: { colour: [0, 0, 0] }, words: { colour: [0, 0, 0] }, here: { colour: [0, 0, 0] } }))] }]);
    assert.match(documentHtml(blocks, { image: () => '' }), /<pre[^>]*><span class="tint"[^>]*><b>return<\/b><\/span> NULL;<\/pre>/u);
});

test('words stand as they are printed: down the page, or lying as the page lies; its head stays level', () => {
    const down = (text, x) => ({ ...line(text, x, 200), box: [x, 200, x + 30, 800], turned: true });
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('header', 100, 40, 400, 80), region('text', 500, 200, 530, 800), region('text', 600, 200, 630, 800)], lines: [line('head', 100, 50), down('second', 500), down('first', 600)] },
        { page: 2, turn: 3, width: 1000, height: 800, regions: [region('text', 100, 100, 700, 140)], lines: [line('lies', 100, 105)] }]);
    assert.deepEqual(blocks.map(({ way = '', inlines }) => [way, inlines[0].text]), [['', 'head'], ['down', 'first'], ['down', 'second'], ['lies-down', 'lies']]);
    assert.deepEqual([...documentHtml(blocks).matchAll(/<div class="([^"]+)"/gu)].map(([, name]) => name), ['way down', 'way lies-down']);
});

test('a picture keeps the words printed on it, light letters keep their colour, and a listing in a plain frame stays text', { skip: !hasPython() }, async () => {
    // What the layout model says is given; what is made of it is tried, on a page drawn here: a dark picture with light words, and a frame with dark ones.
    const script = `
import cv2, json, numpy as np
from marks import look, pieces_of, placed
page = np.full((1000, 800, 3), 255, np.uint8); page[50:500, 50:750] = (40, 20, 20)
cv2.putText(page, "LIGHT", (250, 300), cv2.FONT_HERSHEY_SIMPLEX, 3, (30, 30, 230), 8)
cv2.rectangle(page, (50, 700), (750, 800), (90, 0, 0), 2); cv2.putText(page, "int pipe", (70, 760), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (0, 0, 0), 3)
region = lambda label, score, *box: {"label": label, "score": score, "box": list(box)}
found = [region("text", .8, 240, 220, 560, 320), region("image", .3, 48, 48, 752, 502), region("image", .1, 48, 48, 240, 502), region("algorithm", .5, 60, 710, 280, 780), region("image", .2, 48, 698, 752, 802)]
gray = cv2.cvtColor(page, cv2.COLOR_BGR2GRAY)
print(json.dumps([[(one["label"], one["box"]) for one in placed(found, page, pieces_of(gray))], look(page, gray, [240, 225, 560, 312])["colour"], look(page, gray, [66, 722, 280, 772])["colour"]]))`;
    const { stdout } = await promisify(execFile)(PYTHON, ['-c', script], { cwd: path.join(import.meta.dirname, '../document/scan'), env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    assert.deepEqual(JSON.parse(stdout), [[['image', [48, 48, 752, 502]], ['algorithm', [60, 710, 280, 780]]], [230, 30, 30], [0, 0, 0]]);
});

test('a picture reaches as far as the words printed in it', () => {
    const line = { text: 'Address', score: 1, box: [80, 300, 200, 330], words: [{ text: 'Address', score: 1, box: [80, 300, 200, 330], height: 21 }] };
    const { blocks: [figure] } = buildScan([{ page: 1, width: 1000, height: 1400, lines: [line], regions: [{ label: 'image', box: [120, 200, 600, 900], score: 1 }] }]), { type, box, places } = figure;
    assert.deepEqual(places, [[[0, 7, .0094, .1479, .2264, .0423]]], 'each word knows where in the picture it stands');
    assert.match(documentHtml([figure], { image: () => '', placed: true }), /<span class="said placed">\n<span style="left: 0\.94%; top: 14\.79%; width: [^"]*; font-size: [\d.]+cqw">Address<\/span><\/span>/u);
    assert.match(documentHtml([figure], { image: () => '' }), /<span class="said">\nAddress<\/span>/u, 'an EPUB keeps them behind the picture');
    assert.equal(type, 'figure'); assert.ok(box.x0 <= 80 && box.x1 >= 600 && box.y0 <= 200 && box.y1 >= 900, JSON.stringify(box));
});

test('small kana beside a line go to the characters they stand at, however wide their box was drawn', () => {
    const line = (text, box, step) => ({ text, score: 1, turned: true, box, words: [...text].map((letter, i) => ({ text: letter, score: 1, box: [box[0], box[1] + i * step, box[2], box[1] + (i + 1) * step] })) });
    const made = withReadings([line('容易な道', [100, 100, 134, 232], 33), line('たやす', [128, 102, 153, 165], 21), line('そのみち', [60, 100, 94, 232], 33)].map(one => ({ ...one, size: lineSize(one) })));
    assert.deepEqual(made.map(({ text }) => text), ['容易な道', 'そのみち']); assert.equal(made[0].words[0].ruby, 'たやす');
});

test('the words of a picture stand unseen after it; a formula keeps them as its description', () => {
    const box = { x0: 0, y0: 0, x1: 100, y1: 100 }, html = documentHtml([{ id: 'b1', page: 1, start: true, type: 'figure', box, text: ['High Memory', 'a < b'] }, { id: 'b2', page: 1, type: 'figure', kind: 'formula-picture', box, text: ['x = 1'] }], { image: ({ id }) => id });
    assert.match(html, /<span class="said">\nHigh Memory\na &lt; b<\/span><\/figure>/u);
    assert.match(html, /alt="x = 1"/u); assert.equal(html.match(/class="said"/gu).length, 1);
});

test('parts printed side by side stand side by side, each with what is printed under it, and the caption stands below them all', () => {
    const at = [100, 320, 540], page = { page: 1, width: 800, height: 1000, regions: [region('text', 80, 60, 720, 90), ...at.flatMap(x => [region('image', x, 200, x + 160, 360), region('figure_title', x + 40, 370, x + 120, 395)]), region('figure_title', 290, 420, 510, 445)],
        lines: [line('The words above the pictures reach from one side to the other', 85, 65), line('Left', 160, 372), line('Mid', 385, 372), line('Right', 595, 372), line('Fig. 7: three results', 295, 422)] };
    const { blocks } = buildScan([page]), columns = blocks.filter(({ column }) => column);
    assert.deepEqual(columns.map(({ type, column }) => [type, column]), [1, 2, 3].flatMap(n => [['figure', n], ['paragraph', n]]));
    assert.equal(blocks.at(-1).inlines[0].text, 'Fig. 7: three results'); assert.equal(blocks.at(-1).column, undefined); assert.equal(blocks.at(-1).align, 'center');
});

test('a formula in a line says what the words say, better; one with signs nobody else saw, over several lines or where nothing is written marks nothing', () => {
    const formula = (latex, ...box) => ({ ...region('formula', ...box), latex, sure: 0.95, score: 0.01, inline: true });
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('text', 0, 100, 800, 160), formula('\\overbrace{12}^{\\infty}', 165, 104, 195, 126), formula("A^{'}", 238, 104, 262, 126), formula('\\frac{a}{b}', 90, 100, 400, 160), formula('x^{2}', 300, 600, 500, 900)], lines: [line("of size 12 and A' here", 90, 105), line('and more of the text', 90, 135)] }]);
    assert.equal(blocks.length, 1);
    assert.deepEqual(blocks[0].inlines.filter(({ latex }) => latex).map(({ text }) => text), ["A'"]);
});

test('a formula the recogniser broke into pieces is one again, in the line it was printed in', () => {
    const integral = { ...region('formula', 392, 90, 470, 134), latex: '\\int_0^1\\frac{4}{1+x^2}\\,dx', sure: 0.97, score: 0.74, inline: true };
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('text', 0, 90, 800, 165), integral],
        lines: [line('5. It can be approximated by', 90, 102), line('4', 420, 92), line('1+x2', 404, 114), line('dx. Write', 448, 102), line('a program that computes it', 110, 140)] }]);
    assert.equal(blocks.length, 1);
    assert.deepEqual(blocks[0].inlines.map(({ text, latex }) => latex || text), ['5. It can be approximated by ', integral.latex, '. Write a program that computes it']);
    assert.ok(blocks[0].indent > -3, 'it hangs as far as its second line, not as far as the fraction');
});

test('two readings are the same whichever sign of a kind they write: less than, dots, dashes', () => {
    const read = (latex, said) => buildScan([{ page: 1, width: 800, height: 1000, regions: [region('text', 0, 90, 800, 130), { ...region('formula', 98, 98, 101 + 10 * said.length, 124), latex, sure: 0.9, inline: true }], lines: [line(`${said} here`, 100, 100)] }]).blocks[0].inlines.some(run => run.latex);
    assert.ok(read('p(s^{\\prime}|s)>0', 'p(s′|s) > 0'));
    assert.ok(read('R_1,\\ldots,R_5', 'R1, . . ., R5'));
    assert.ok(read('x_1-1', 'x1 – 1'));
    assert.ok(!read('\\aleph^{+}', 'S+'), 'another letter is another reading');
});

test('a part whose words stand elsewhere is not shown again; one nothing was read of is shown as it is printed', () => {
    const pages = [1, 2, 3, 4].map(page => ({ page, width: 800, height: 1000, regions: [region('paragraph_title', 80, 20, 400, 45), region('text', 80, 100, 720, 130), region('text', 700, 300, 720, 320)], lines: [line('The chapter', 85, 22), line(String(page + 70), 700, 22), line(`Page ${'abcd'[page - 1]} has words of its own that fill it`, 85, 105)] }));
    assert.deepEqual(buildScan(pages).blocks.filter(({ page }) => page === 2).map(({ type }) => type), ['aside', 'aside', 'paragraph', 'figure']);
});

test('a hyphen at the end of a line stays where the book writes the word with it, and a title has one weight', () => {
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('paragraph_title', 80, 40, 500, 65), region('text', 80, 100, 720, 200)], lines: [line('Optimal Policies and Functions', 85, 42, { Optimal: { stroke: 4 }, Policies: { stroke: 2 }, Functions: { stroke: 4 }, and: { stroke: 4 } }), line('the action-value function and the action-', 85, 105), line('value of a state in this exam-', 85, 135), line('ple of the text of the book', 85, 165)] }]);
    assert.deepEqual(blocks[0].inlines, [{ text: 'Optimal Policies and Functions', bold: true }]);
    assert.equal(blocks[1].inlines.map(({ text }) => text).join(''), 'the action-value function and the action-value of a state in this example of the text of the book');
});

test('the numbers beside a listing stand in its lines, though the listing was seen without them', () => {
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('algorithm', 125, 100, 700, 190)], lines: [line('1', 100, 105), line('int main() {', 140, 105), line('2', 100, 135), line('return 0;', 180, 135), line('3', 100, 165), line('}', 140, 165)] }]);
    assert.deepEqual(blocks.map(({ type, inlines }) => [type, inlines.map(({ text }) => text).join('')]), [['code', '1   int main() {\n2       return 0;\n3   }']]);
});

test('a number whose box touches the words after it stands before them', () => {
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('paragraph_title', 90, 95, 400, 130)], lines: [{ ...line('Images and Cards', 118, 100), box: [118, 99, 300, 120] }, { ...line('g)', 98, 102), box: [98, 102, 130, 122] }] }]);
    assert.equal(blocks[0].inlines.map(({ text }) => text).join(''), 'g) Images and Cards');
});

test('the number of a line written from the right stands first in it', () => {
    const { blocks } = buildScan([{ page: 1, width: 800, height: 1000, regions: [region('text', 400, 95, 700, 130)], lines: [{ ...line('כתב', 500, 100), rtl: true, box: [500, 100, 660, 120] }, { ...line('1.', 680, 100), box: [680, 100, 700, 120] }] }]);
    assert.equal(blocks[0].inlines.map(({ text }) => text).join(''), '1. כתב');
});
