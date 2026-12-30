// From what the models say of a page's picture (reader.py) to the blocks of a document. The layout model has said what each region
// is, the recogniser what is written in it; here the two are only put together. What no region holds becomes a paragraph where it stands.
import { typeSize } from '../geometry.mjs';
import { centredLines } from '../flow.mjs';
import { fontName } from '../own.mjs';
import { binds, setText } from '../html.mjs';

const PICTURE = new Set(['image', 'chart', 'seal', 'table', 'formula']), ASIDE = new Set(['header', 'footer', 'number']);   // tables are shown as they are printed, and so are formulas nobody could read
const LIES = { 1: 'lies-up', 2: 'over', 3: 'lies-down' };   // how a page is printed that is set upright by so many quarter turns to the right
const SURE = 0.5, LEAN = 0.06, LEAN_LETTER = 0.09 /* a letter by itself shows its lean less surely than a word */, COLOURED = 70, EDGE = 5,   // (pixels) the model's box ends on a picture's outermost line
    HEAVY = 1.22,   // how much thicker than the book's text, for its size, a bold letter is drawn: an upright one of another face is up to 1.2
    SLANTED = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u,   // the scripts that have italics
    BULLET = /^[•◦▪■●○‣]\s*/u;

const middle = ([x0, y0, x1, y1]) => [(x0 + x1) / 2, (y0 + y1) / 2];
const holds = (box, inner) => { const [x, y] = middle(inner); return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]; };
const size = ([x0, y0, x1, y1]) => (x1 - x0) * (y1 - y0);
const median = values => { const sorted = [...values].sort((a, b) => a - b), half = sorted.length / 2; return sorted.length ? (sorted[Math.ceil(half) - 1] + sorted[Math.floor(half)]) / 2 : 0; };

/** The side of the page a line stands nearer to; in the middle when both are about as far. */
const meet = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const sideOf = ([x0, , x1], width) => Math.abs(x0 - (width - x1)) < 0.1 * width ? 'center' : x0 < width - x1 ? 'left' : 'right';
/** Lines side by side are one row; lines that run down the page are read as the file has them. */
function rowsOf(lines) {
    const rows = [];
    if (lines.filter(line => line.turned).length > lines.length / 2) return [...lines].sort((a, b) => b.box[2] - a.box[2]).map(line => ({ box: line.box, lines: [line], turned: true }));
    for (const line of [...lines].sort((a, b) => a.box[1] - b.box[1])) {
        const shared = (box, side) => (Math.min(box[side + 2], line.box[side + 2]) - Math.max(box[side], line.box[side])) / Math.min(box[side + 2] - box[side], line.box[side + 2] - line.box[side]);
        const row = rows.find(({ box }) => shared(box, 0) < 0.5 && shared(box, 1) > 0.5);   // (the boxes of neighbours may touch)
        if (row) { row.lines.push(line); row.box = [Math.min(row.box[0], line.box[0]), Math.min(row.box[1], line.box[1]), Math.max(row.box[2], line.box[2]), Math.max(row.box[3], line.box[3])]; } else rows.push({ box: line.box, lines: [line] });
    }
    for (const row of rows) { const back = row.lines.some(line => line.rtl); row.lines.sort((a, b) => back ? b.box[0] - a.box[0] : a.box[0] - b.box[0]); }
    return rows;
}
/**
 * The lines that repeat from page to page. Only the first and the last row of a page can be its head or foot: they are when they
 * hold the page's own number, which counts along with the pages, or the same words (numbers aside) at the same height. `rows`: a Map from a page to its rows.
 */
function repeated(pages, rows, body) {
    const found = new Set(), count = (map, key, entry) => map.set(key, [...(map.get(key) || []), entry]), several = 3;
    const behind = new Map(), alike = new Map();
    for (const { page, height } of pages) for (const row of new Set([rows.get(page)[0], rows.get(page).at(-1)].filter(row => row && sizeOf([row]) < 1.3 * body))) {   // larger letters are a title
        for (const line of row.lines) if (/^\d{1,4}$/u.test(line.text)) count(behind, Number(line.text) - page, { page, row });
        const words = row.lines.map(({ text }) => text).join(' ').replace(/\d+/gu, '#').toLowerCase();
        count(alike, `${words} ${Math.round(40 * row.box[1] / height)}`, { page, row });
    }
    const pagesOf = entries => new Set(entries.map(({ page }) => page)).size, most = [...behind.values()].sort((a, b) => pagesOf(b) - pagesOf(a))[0] || [];
    for (const entries of [most, ...alike.values()]) if (pagesOf(entries) >= several) for (const { row } of entries) for (const line of row.lines) found.add(line);
    return found;
}
const DENSE = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/u;   // writing without spaces between words
const sizeOf = rows => median(rows.flatMap(row => row.lines.flatMap(({ words }) => words.map(typeSize).filter(Boolean))));
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const hex = colour => `#${colour.map(value => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
/** The words of a line with their looks, how thick they are drawn for the line's size (`weight`), and whether a space stands before them, as the recogniser wrote it. */
function wordsOf(line) {
    const em = median(line.words.map(typeSize).filter(Boolean));   // a word by itself does not show its size as surely
    let at = 0;
    return line.words.map(word => {
        const from = line.text.indexOf(word.text, at), found = from < 0 ? at : from, spaced = /\s/u.test(line.text.slice(at, found)) || !at;
        at = found + word.text.length;
        return { ...word, spaced, weight: word.height ? word.stroke / em : word.stroke };
    });
}
/** Text with its looks; `kept` keeps its lines as they are printed. A word of one or two letters leans as its picture says only when that is plain; its weight goes with its neighbours. */
function inlinesOf(rows, { usual, black, broken }, kept = {}) {
    const words = rows.flatMap(row => row.lines.flatMap(wordsOf)), runs = [];
    const letters = ({ text }) => text.match(/\p{L}/gu)?.length || 0, heavy = words.map(word => letters(word) > 2 && word.weight > HEAVY * usual);
    // A title or a page's head is printed in one weight, and a title's larger letters are drawn thinner for their size; otherwise a short word or a number is as heavy as the words around it.
    if (kept.title) heavy.fill(median(words.filter(word => letters(word) > 2).map(({ weight }) => weight)) > (kept.title === 'large' ? (1 + HEAVY) / 2 : HEAVY) * usual);
    else words.forEach((word, i) => { heavy[i] ||= letters(word) < 3 && word.weight > HEAVY * usual && (i ? heavy[i - 1] : heavy.find((_, n) => letters(words[n]) > 2)) || false; });
    words.forEach((word, i) => {
        const bold = word.bold ?? heavy[i], face = word.face?.title && fontName(word.face.title), italic = word.italic || SLANTED.test(word.text) && word.lean >= (letters(word) > 1 ? LEAN : LEAN_LETTER);
        const first = i > 0 && rows.some(row => row.lines[0].words[0]?.box === word.box);
        if (first && kept.lines) runs.push({ br: true, text: '\n' });
        // A word with its reading above it is one thing.
        if (word.under) { runs.findLast(run => run.ruby).text += word.text; return; }
        if (word.latex) { if (word.spaced && runs.length) { if (runs.at(-1).br || runs.at(-1).latex) runs.push({ text: ' ' }); else runs.at(-1).text += ' '; } runs.push({ text: word.text, latex: word.latex }); return; }
        const last = runs.at(-1), hyphen = word.spaced && /[-\u00ad]$/u.test(last?.text || '') && first && /^\p{Ll}/u.test(word.text);
        if (hyphen && !broken(last.text, word.text)) last.text = last.text.slice(0, -1);
        const colour = word.colour && letters(word) > 0 && far(word.colour, black) > COLOURED ? last?.colour && far(word.colour, last.colour) < COLOURED ? last.colour : word.colour : null;
        const text = `${word.spaced && runs.length && !hyphen && !last.br && !(DENSE.test(last.text.at(-1)) && DENSE.test(word.text[0])) ? ' ' : ''}${word.text}`;
        const href = word.href || undefined, page = word.linkPage || undefined;
        if (last && !last.br && !last.latex && Boolean(last.italic) === italic && Boolean(last.bold) === bold && (last.colour || null) === colour && last.script === word.script && Boolean(last.caps) === Boolean(word.caps) && Boolean(last.mono) === Boolean(word.mono && !kept.code) && last.face === (face || undefined) && last.href === href && last.page === page && !last.ruby && !word.ruby) last.text += text; else runs.push({ text, ...(italic && { italic }), ...(bold && { bold }), ...(colour && { colour }), ...(word.script && { script: word.script }), ...(word.caps && { caps: true }), ...(word.mono && !kept.code && { mono: true }), ...(face && { face }), ...(href && { href }), ...(page && { page }), ...(word.ruby && { ruby: word.ruby }) });
    });
    return runs.map(({ colour, ...run }) => ({ ...run, ...(colour && { colour: hex(colour) }) }));
}
const letters = text => text.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, ''), SIGNS = { '′': "'", '’': "'", '∗': '*', '⋆': '*', '−': '-', '–': '-', '∣': '|' }, signs = text => [...text.normalize('NFKD').replace(/[\p{L}\p{N}\s\p{Cf}]/gu, '')].map(sign => SIGNS[sign] || sign);
/** Whether a formula has the letters of the words, and no sign that nobody else saw there. */
const sameLetters = (latex, words) => { const said = words.map(({ text }) => text).join(''), set = setText(latex) ?? '', seen = signs(said); return letters(set) === letters(said) && signs(set).every(sign => seen.includes(sign)); };
/** What the formula reader wrote, in the LaTeX that is drawn: the spaces between its letters are none of the text (those it writes as ~), \\name … \\endname is an environment, and what stands by itself is set as large as such a formula is. */
export function latexOf({ latex, inline }) {
    let said = latex.replace(/(\\text[a-z]*\s*\{)([^{}]*)\}/gu, (_, name, text) => `${name}${text.replace(/(\\[a-zA-Z]+ )| /gu, '$1')}}`).replace(/\\([a-z]+)(?![a-zA-Z])(.*?)\\end\1(?![a-zA-Z])/gsu, '\\begin{$1}$2\\end{$1}');
    if (inline) return said;
    /** Where the group that opens at `from` ends. */
    const end = from => { let deep = 0; for (let at = from; at < said.length; at += 1) { if (said[at] === '\\') at += 1; else if (said[at] === '{') deep += 1; else if (said[at] === '}' && !--deep) return at + 1; } return said.length; };
    for (const { index, 0: { length } } of [...said.matchAll(/\\mathop\s*(?=\{)/gu)].reverse()) { const to = end(index + length); if (/^\s*[_^]/u.test(said.slice(to))) said = `${said.slice(0, to)}\\limits${said.slice(to)}`; }
    // Lines that make up the whole formula are no table within one.
    const steps = [...said.matchAll(/\\(begin|end)\s*\{\s*array\s*\}/gu)];
    let deep = 0;
    const last = steps.find(([, step]) => { deep += step === 'begin' ? 1 : -1; return !deep; });
    if (last && !said.slice(0, steps[0].index).trim() && !said.slice(last.index + last[0].length).trim()) said = `\\begin{darray}${said.slice(steps[0].index + steps[0][0].length, last.index)}\\end{darray}`;
    return said;
}
/** Whether what the formula reader made of a region stands, and not the words read there: they say the same, or it is the surer reading. What stands by itself and sets signs above and under each other no words can say. */
const isRead = ({ label, latex, sure, inline }, words) => label === 'formula' && latex && setText(latex) !== null && !words.some(word => word.latex) && (!words.length || !inline && binds(latex) || sameLetters(latex, words) || sure > words.reduce((sum, { score }) => sum + score, 0) / words.length);
/** A page whose lines have the formulas in them as LaTeX, in place of the words the recogniser made of them. */
function withFormulas(page) {
    page = { ...page, regions: page.regions.map(region => region.latex ? { ...region, latex: latexOf(region) } : region) };
    const done = new Set(), regions = [];
    let { lines } = page;
    /** Whether nothing was read where a formula is said to be: what reaches into the words of two lines, or stands within one word, is a piece of them, and a gap no wider than the others of its line is only a space. */
    const clear = (box, { words }) => {
        const met = page.lines.map(line => line.words.filter(word => word.box[0] < box[2] && word.box[2] > box[0] && word.box[1] < box[3] && word.box[3] > box[1])).filter(words => words.length);
        const next = words.findIndex(word => word.box[0] > middle(box)[0]), gaps = words.slice(1).map((word, i) => word.box[0] - words[i].box[2]);
        return met.length < 2 && !met.flat().some(word => holds(word.box, box)) && (next < 1 || gaps.every((gap, i) => i === next - 1 || gap < gaps[next - 1]));
    };
    for (const region of page.regions.filter(({ inline }) => inline).sort((a, b) => b.score - a.score)) {
        // What was read apart and lies in it whole (an integral's ends, a fraction's halves) is a piece of it, no line of the text.
        const { box, latex } = region, over = lines.filter(line => line.box[0] < box[2] && line.box[2] > box[0]), crosses = line => !line.turned && !line.rtl && middle(box)[1] > line.box[1] && middle(box)[1] < line.box[3];
        const inside = over.filter(line => line.words.every(word => holds(box, word.box))), pieces = over.some(line => crosses(line) && !inside.includes(line)) ? inside : [], whole = over.filter(line => !pieces.includes(line));
        const parts = whole.filter(crosses).sort((a, b) => a.box[0] - b.box[0]);
        if (!parts.length) continue;
        done.add(region);
        if (rowsOf(whole.filter(line => parts.includes(line) || middle(line.box)[1] > box[1] && middle(line.box)[1] < box[3])).length > 1) continue;   // over several lines nothing stands in a line
        // The line it cut in two is one again.
        const line = parts.length > 1 ? { ...parts[0], text: parts.map(({ text }) => text).join(' '), words: parts.flatMap(({ words }) => words), box: [parts[0].box[0], Math.min(...parts.map(({ box }) => box[1])), parts.at(-1).box[2], Math.max(...parts.map(({ box }) => box[3]))] } : parts[0];
        let touched = line.words.filter(word => holds(box, word.box));
        // Its box may end within a word that it has read to the end.
        const next = line.words[line.words.indexOf(touched.at(-1)) + 1];
        if (touched.length && next && latex && sameLetters(latex, [...touched, next])) touched = [...touched, next];
        // It stands within a longer word, or says nothing the words do not: then they stay as they were read.
        // Words that stand one above the other cannot say how: there only the formula reader does.
        const stacked = rowsOf(pieces).length > 1 && latex && setText(latex) !== null && !touched.some(word => word.latex);
        if (!stacked && !isRead(region, touched) || !binds(latex) || !touched.length && !clear(box, line)) continue;
        let from = 0;
        const places = line.words.map(word => { const start = Math.max(from, line.text.indexOf(word.text, from)); from = start + word.text.length; return [start, from]; });
        const first = touched.length ? line.words.indexOf(touched[0]) : line.words.filter(word => word.box[0] < box[0]).length, last = first + touched.length;
        let [start, end] = touched.length ? [places[first][0], places[last - 1][1]] : Array(2).fill(places[first]?.[0] ?? line.text.length);
        // The comma after it belongs to the sentence.
        const ends = touched.length ? /[.,;:]*$/u.exec(line.text.slice(start, end))[0] : '', after = ends && !/[.,;:]\s*$/u.test(setText(latex)) ? [{ ...touched.at(-1), text: ends, height: 0, box: [box[2], box[1], box[2] + 1, box[3]] }] : [];
        if (after.length) end -= ends.length;
        const text = touched.length ? line.text.slice(start, end) : latex, gap = touched.length ? '' : ' ';
        const read = { ...line, text: `${line.text.slice(0, start)}${gap}${text}${gap}${line.text.slice(end)}`, words: [...line.words.slice(0, first), { text, latex, score: 1, box }, ...after, ...line.words.slice(last)] };
        lines = lines.flatMap(other => other === parts[0] ? [read] : parts.includes(other) || pieces.includes(other) ? [] : [other]);
    }
    for (const region of page.regions) if (!done.has(region)) {
        const words = page.lines.filter(line => holds(region.box, line.box)), read = isRead(region, words);
        // Where the words are the surer reading, and say all there is to say, they are text.
        const plain = !read && !region.inline && region.label === 'formula' && words.length && region.latex && setText(region.latex) !== null && !binds(region.latex);
        regions.push({ ...region, ...(plain && { label: 'text' }), read });
    }
    return { ...page, lines, regions };
}
/** Rows of cells: the lines say where columns begin, and every word stands in the column it is printed in. */
function cellsOf(rows, inlines) {
    const near = median(rows.map(({ box }) => box[3] - box[1])), rtl = rows.some(row => row.lines.some(line => line.rtl)), side = rtl ? 2 : 0, starts = [];
    const xs = rows.flatMap(row => row.lines.map(({ box }) => box[side])).sort((a, b) => rtl ? b - a : a - b);
    for (const x of xs) if (!starts.length || Math.abs(x - starts.at(-1)) > near) starts.push(x);
    return rows.map(row => {
        const cells = starts.map(() => ({ text: '', words: [] }));
        for (const line of row.lines) for (const word of wordsOf(line)) {
            const at = starts.findLastIndex(x => rtl ? word.box[2] <= x + near / 2 : word.box[0] >= x - near / 2);
            const cell = cells[Math.max(0, at)];
            cell.text += (cell.text && (word.spaced || word === line.words[0]) ? ' ' : '') + word.text; cell.words.push(word);
        }
        return cells.map(cell => cell.words.length ? inlines([{ lines: [cell] }]) : []);
    });
}
/** Program text: every word stands in the column it is printed in, in its own colour and weight. */
function codeOf(rows, box, inlines) {
    const words = rows.flatMap(row => row.lines.flatMap(line => line.words)), long = words.filter(({ text }) => text.length > 3), letter = median((long.length ? long : words).map(({ text, box: own }) => (own[2] - own[0]) / text.length)) || 1;
    const pitch = median(rows.slice(1).map((row, i) => row.box[1] - rows[i].box[1])), left = Math.min(box[2], ...rows.map(row => row.box[0]));
    const runs = [];
    rows.forEach((row, i) => {
        let before = i ? row.box[1] - rows[i - 1].box[1] > 1.6 * pitch ? '\n\n' : '\n' : '', length = 0;
        for (const line of row.lines) {
            const lead = Math.max(length ? 1 : 0, Math.round((line.box[0] - left) / letter) - length), styled = inlines([{ lines: [line] }]);
            styled[0].text = before + ' '.repeat(lead) + styled[0].text; before = '';
            length += lead + line.text.length;
            runs.push(...styled);
        }
    });
    return runs;
}

/** Parts that are printed side by side get the column they stand in, and go from one column to the next: all that is read from one part to the last that stands beside it. */
function sideBySide(parts, rtl, skip = part => Boolean(part.column)) {
    const inside = (a, b) => middle(b)[1] > a[1] && middle(b)[1] < a[3], beside = (a, b) => (inside(a.box, b.box) || inside(b.box, a.box)) && (a.box[2] <= b.box[0] || b.box[2] <= a.box[0]), out = [];
    for (let i = 0; i < parts.length;) {
        let end = i;
        for (let at = i; at <= end && !skip(parts[i]); at += 1) end = Math.max(end, parts.findLastIndex(part => !skip(part) && beside(parts[at], part)));
        const group = parts.slice(i, end + 1), columns = [];
        for (const part of [...group].sort((a, b) => a.box[0] - b.box[0])) if (columns.length && part.box[0] < columns.at(-1).to) { columns.at(-1).parts.add(part); columns.at(-1).to = Math.max(columns.at(-1).to, part.box[2]); } else columns.push({ parts: new Set([part]), to: part.box[2] });
        if (columns.length < 2) { out.push(parts[i]); i += 1; continue; }
        if (rtl) columns.reverse();
        for (const [n, column] of columns.entries()) for (const part of group) if (column.parts.has(part)) out.push(Object.assign(part, { column: n + 1, colGroup: `s${i}` }));
        i = end + 1;
    }
    return out;
}

/** Where the words of a line stand in a picture: [from, to] of its letters, and the left, top, width and height as parts of the picture's. */
function placesOf({ text, words }, { x0, y0, x1, y1 }) {
    let at = 0;
    return words.flatMap(({ text: word, box }) => {
        const from = text.indexOf(word, at), part = (value, start, end) => Math.round(1e4 * (value - start) / (end - start)) / 1e4;
        if (!word || from < 0) return [];
        at = from + word.length;
        return [[from, at, part(box[0], x0, x1), part(box[1], y0, y1), part(box[2] - box[0], 0, x1 - x0), part(box[3] - box[1], 0, y1 - y0)]];
    });
}

/** `pages`: [{ page, width, height, lines, regions }]. Gives { blocks, doubts }. Everything that was read is in the blocks; `doubts` only lists
 * what the recogniser was not sure of. */
export function buildScan(found) {
    const pages = found.map(withFormulas);
    const blocks = [], doubts = [], flowed = new Set(), sourceLines = new Map(), rows = new Map(pages.map(({ page, lines }) => [page, rowsOf(lines)]));
    const usual = median(pages.flatMap(({ lines }) => lines.flatMap(line => wordsOf(line).map(({ weight }) => weight).filter(Number.isFinite)))),
        body = median(pages.flatMap(({ lines, regions }) => lines.filter(line => regions.some(({ label, box }) => label === 'text' && holds(box, line.box))).flatMap(({ words }) => words.map(typeSize).filter(Boolean)))),
        colours = pages.flatMap(({ lines }) => lines.flatMap(({ words }) => words.map(({ colour }) => colour).filter(Boolean))), black = [0, 1, 2].map(i => median(colours.map(colour => colour[i])));   // the colour most of the text is printed in
    // A hyphen at the end of a line stays where the book writes the word with it elsewhere, and never without.
    const compounds = new Set(), plain = new Set(), book = { usual, black, broken: (start, end) => { const [a] = /[\p{L}-]*-$/u.exec(start) || [''], [b] = /^[\p{L}-]*/u.exec(end), word = (a + b).toLowerCase(); return Boolean(a) && compounds.has(word) && !plain.has((a.slice(0, -1) + b).toLowerCase()); } };
    for (const { lines } of pages) for (const { text } of lines) for (const [word] of text.toLowerCase().matchAll(/\p{L}+(?:-\p{L}+)*/gu)) (word.includes('-') ? compounds : plain).add(word);
    const running = repeated(pages, rows, body);
    // Where the book's text begins and ends, on its left and on its right pages.
    const edges = [0, 1].map(side => { const own = pages.filter(({ page, lines }) => page % 2 === side && lines.length), end = (pick, at) => median(own.map(({ lines }) => pick(...lines.map(({ box }) => box[at])))); return [end(Math.min, 0), end(Math.max, 2)]; });
    for (const { page, width, height, turn, regions: found, lines } of pages) {
        const [edge, right] = edges[page % 2];
        const slope = median(lines.map(line => line.turn || 0));   // how the sheet lay when it was copied
        const regions = found.filter(region => !region.inline || lines.some(line => holds(region.box, line.box)) && !found.some(other => !other.inline && meet(other.box, region.box)));   // a formula within a line belongs to the part it touches; where no line is, it marks nothing
        const taken = new Set(), down = lines.filter(line => line.turned).length > lines.length / 2;
        for (const { text, score } of lines) if (score < SURE) doubts.push({ page, text, score });
        // A line belongs to the smallest region that holds it.
        const own = new Map(regions.map(region => [region, []]));
        const heads = rows.get(page).flatMap(row => row.lines.some(line => running.has(line)) ? [{ label: 'header', box: row.box, rows: [row] }] : []);
        for (const { rows: [{ lines: own }] } of heads) for (const line of own) taken.add(line);
        for (const line of lines.filter(one => !taken.has(one))) { const home = regions.find(region => region.lines?.includes(line)) || regions.filter(({ box, lines: named }) => !named && holds(box, line.box)).sort((a, b) => size(a.box) - size(b.box))[0]; if (home) { own.get(home).push(line); taken.add(line); } }
        // What stands right beside a part goes on its lines (the numbers of a listing).
        for (const line of lines.filter(one => !taken.has(one) && !one.turned)) {
            const [x0, y0, x1, y1] = line.box, high = y1 - y0, home = regions.find(region => !region.lines && Math.max(region.box[0] - x1, x0 - region.box[2]) < high && (y0 + y1) / 2 > region.box[1] && (y0 + y1) / 2 < region.box[3]);
            if (home) { own.get(home).push(line); taken.add(line); }
        }
        const loose = rowsOf(lines.filter(line => !taken.has(line)));   // rows that no region holds
        const parts = [...regions, ...heads, ...loose.map(row => ({ label: 'text', box: row.box, rows: [row] }))];
        // The model gives the regions in the order they are read; what it left out or saw in the margin goes where it stands, and head and foot around it all.
        const around = parts.filter(({ label }) => ASIDE.has(label)), placed = part => regions.includes(part) && part.label !== 'aside_text', inner = parts.filter(part => !around.includes(part) && placed(part));
        for (const part of parts.filter(part => !around.includes(part) && !placed(part))) { const at = inner.findIndex(({ box }) => box[1] > part.box[1]); inner.splice(at < 0 ? inner.length : at, 0, part); }
        const isHead = ({ box }) => box[1] + box[3] < height;
        // The number of a formula that was read belongs to it.
        const said = part => (part.rows || rowsOf(own.get(part))).flatMap(row => row.lines), flow = [];
        for (const part of inner) {
            const level = middle(part.box)[1], before = part.label === 'formula_number' && flow.findLast(other => other.read && level > other.box[1] && level < other.box[3]);
            if (before) before.number = [before.number, ...said(part).map(({ text }) => text)].filter(Boolean).join(' ');
            else flow.push(part);
        }
        const noSide = part => Boolean(part.column) || part.label === 'lying' || down && said(part).every(line => line.turned);
        parts.splice(0, parts.length, ...around.filter(isHead), ...sideBySide(flow, lines.filter(({ rtl }) => rtl).length > lines.length / 2, noSide), ...around.filter(part => !isHead(part)));
        const apart = new Set(parts.filter(({ column, label }) => column || PICTURE.has(label)).flatMap(part => part.rows?.flatMap(row => row.lines) || own.get(part)));
        // Columns that run down the page are read from the right.
        if (down) { const first = part => Math.min(...(part.rows || rowsOf(own.get(part))).flatMap(row => row.lines.map(line => line.turned ? width - line.box[2] : line.box[1] < width / 5 ? -1 : width))); parts.sort((a, b) => first(a) - first(b)); }
        /** How far lines lie askew on the sheet, in degrees, and the room that takes. (A degree is the measure's own error.) */
        const tiltOf = own => { const tilt = Math.round((median(own.map(line => line.turn || 0)) - slope) * 180 / Math.PI), sides = at => own.map(({ box }) => box[at]); return !own.length || turn || down || Math.abs(tilt) < 2 ? {} : { tilt, room: [Math.max(...sides(2)) - Math.min(...sides(0)), Math.max(...sides(3)) - Math.min(...sides(1))].map(value => Math.round(10 * value / body) / 10) }; };
        for (const region of parts) {
            const { label, box } = region, written = region.rows || rowsOf(own.get(region)), [x0, y0, x1, y1] = box, way = LIES[turn] || down && written.length && written.every(row => row.turned) && 'down', block = { id: `b${blocks.length + 1}`, page, box: { x0, y0, x1, y1 }, ...(way && { way }) }, before = blocks.findLast(({ type }) => type !== 'aside');
            if (ASIDE.has(label)) {
                // Each stands at the side of the page it is printed on.
                for (const line of written.flatMap(row => row.lines)) blocks.push({ ...block, id: `b${blocks.length + 1}`, type: 'aside', size: Math.round(100 * sizeOf([rows.get(page).find(row => row.lines.includes(line))]) / body) / 100 || 1, ...tiltOf([line]), align: sideOf(line.box, width), inlines: inlinesOf([{ lines: [line] }], book, { title: true }) });
                continue;
            }   // written, but no part of what is read on
            if (region.column) { block.column = region.column; block.colGroup = `${page}:${region.colGroup}`; }
            if (region.read) { blocks.push({ ...block, type: 'formula', latex: region.latex, ...(region.number && { label: region.number }), text: written.flatMap(row => row.lines.map(({ text }) => text)).join(' ') }); continue; }
            if (!written.length && lines.some(line => holds(box, line.box))) continue;   // its words stand elsewhere
            if (PICTURE.has(label) || !written.length) {   // a part nothing was read of is shown as it is printed
                // It reaches as far as the words that are printed in it.
                const inner = [box, ...written.map(row => row.box)], most = (reach, at) => reach(...inner.map(one => one[at])), said = written.flatMap(row => row.lines);
                const reach = { x0: Math.max(0, most(Math.min, 0) - EDGE), y0: Math.max(0, most(Math.min, 1) - EDGE), x1: most(Math.max, 2) + EDGE, y1: most(Math.max, 3) + EDGE };
                blocks.push({ ...block, box: reach, type: 'figure', ...(label === 'formula' && { kind: 'formula-picture' }), text: said.map(({ text }) => text), places: said.map(line => placesOf(line, reach)) });
                continue;
            }
            if (label === 'grid') {   // the drawn lines say which cell a word is in
                const at = (steps, value) => Math.max(0, Math.min(steps.length - 2, steps.findLastIndex(step => step <= value))), cells = region.ys.slice(1).map(() => region.xs.slice(1).map(() => []));
                for (const line of written.flatMap(row => row.lines)) for (const [column, words] of Map.groupBy(wordsOf(line), word => at(region.xs, middle(word.box)[0]))) cells[at(region.ys, middle(line.box)[1])][column].push({ text: words.map(word => word.text).join(' '), words });
                if (written.some(row => row.lines.some(line => line.rtl))) for (const row of cells) row.reverse();
                blocks.push({ ...block, type: 'table', rows: cells.filter(row => row.some(cell => cell.length)).map(row => row.map(cell => cell.length ? inlinesOf(cell.map(line => ({ lines: [line] })), book) : [])), size: Math.round(100 * sizeOf(written) / body) / 100 || 1 }); continue;
            }
            if (label === 'lying' || label === 'aside_text' && written[0].turned && !down) { blocks.push({ ...block, type: 'paragraph', align: x0 + x1 < width ? 'left' : 'right', lying: region.turn < 0 ? 'up' : 'down', inlines: inlinesOf(written, book) }); continue; }
            // (A little more or less is the measure's own error.)
            const measured = body ? Math.round(100 * sizeOf(written) / body) / 100 : 1;
            Object.assign(block, tiltOf(written.flatMap(row => row.lines)));
            if (/title/u.test(label) || Math.abs(measured - 1) > 0.1) block.size = measured;
            if (written.filter(row => row.lines.some(line => line.rtl)).length > written.length / 2) block.rtl = true;
            if (label === 'text' && written.length > 1 && !written[0].turned && written.every(row => row.lines.length > 1)) { blocks.push({ ...block, type: 'table', plain: true, rows: cellsOf(written, rows => inlinesOf(rows, book)) }); continue; }
            // Printed around the middle of the page or of its text, further in than the text begins and where no other line of its size does, but one around the same middle (two lines of a title may be as long).
            const em = sizeOf(written), side = block.rtl ? 2 : 0, held = new Set(written.flatMap(row => row.lines));
            const shares = row => lines.some(line => !row.lines.includes(line) && !apart.has(line) && (held.has(line) ? written.length > 2 : Math.abs(line.box[0] + line.box[2] - row.box[0] - row.box[2]) > 0.3 * em) && Math.abs(line.box[side] - row.box[side]) < 0.3 * em && Math.abs(sizeOf([{ lines: [line] }]) - em) < 0.1 * em);
            const centred = written.filter(shares).length <= written.length / 3 && [width / 2, (edge + right) / 2].some(centre => {
                // The room it leaves on either side of that middle. Where only one side has any, the line is indented, not centred.
                const inside = Math.max(...written.map(({ box: [from, , to] }) => Math.min(from - edge, 2 * centre - edge - to)));
                return inside > em && written.every(({ box: [from, , to] }) => Math.abs((from + to) / 2 - centre) < Math.min(em, inside / 2));
            });
            if (centred && way !== 'down') block.align = 'center';
            const inlines = label === 'algorithm' ? null : inlinesOf(written, book, { lines: block.align === 'center' || Boolean(block.tilt), title: /title/u.test(label) && label !== 'figure_title' && 'large' }), text = inlines?.map(run => run.text).join('') || '';
            // Its first line begins further in than the next, or further out, as it is printed.
            const starts = written.slice(0, 2).map(({ box: [from, top, to] }) => way === 'down' ? top : block.rtl ? -to : from), indent = starts.length > 1 ? (starts[0] - starts[1]) / body : 0;
            if (Math.abs(indent) > 0.5 && !block.align && !block.tilt) block.indent = Math.round(10 * indent) / 10;
            const add = made => { blocks.push(made); sourceLines.set(made, written.flatMap(row => row.lines)); return made; };
            if (label === 'content') for (const row of written) {
                const said = inlinesOf([row], book), last = said.at(-1), [, dots = '', number = ''] = /([\s.·…]{4,})(\S{1,6})$/u.exec(last.text) || [];
                if (number) last.text = last.text.slice(0, -(dots + number).length);
                blocks.push({ ...block, id: `b${blocks.length + 1}`, ...(number ? { type: 'entry', number, inset: [Math.max(0, Math.round((row.box[0] - x0) / body * 10) / 10), 0] } : { type: 'paragraph' }), inlines: said });
            }
            else if (label === 'algorithm') blocks.push({ ...block, align: undefined, type: 'code', inlines: codeOf(written, box, rows => inlinesOf(rows, book, { code: true })) });
            else if (label === 'doc_title' || label === 'paragraph_title') add({ ...block, type: 'heading', level: label === 'doc_title' ? 1 : 3, inlines });
            else if (BULLET.test(text)) { inlines[0].text = inlines[0].text.replace(BULLET, ''); blocks.push({ ...block, type: 'item', marker: '•', depth: 0, inlines: inlines.filter(run => run.text.trim()) }); }
            // A paragraph that broke off at the end of a page goes on; its words stay on the page they are printed on.
            else if (before?.type === 'paragraph' && !before.lying && before.page === page - 1 && /[\p{Ll},\-\u00ad]$/u.test(before.inlines.at(-1).text) && /^\p{Ll}/u.test(text)) {
                before.inlines.at(-1).text = before.inlines.at(-1).text.replace(/\u00ad$/u, '-');
                const made = add({ ...block, indent: 0, type: 'paragraph', goesOn: true, inlines });
                if (written.length > 1) flowed.add(made);
            }
            else {
                const made = add({ ...block, type: 'paragraph', inlines });
                if (written.length > 1) flowed.add(made);
            }
        }
    }
    // Every block stands as far in as it is printed: from the left edge of its page's text, or of its column where blocks stand side by side.
    for (const own of Map.groupBy(blocks.filter(({ type }) => type !== 'aside'), ({ page }) => page).values()) for (const block of own) {
        const { page, box: { x0, y0, x1 } } = block;
        const column = block.colGroup
            ? own.filter(other => other.colGroup === block.colGroup && other.column === block.column && other.align !== 'center')
            : own.filter(({ align }) => align !== 'center');
        const inset = (block.way === 'down' ? y0 - Math.min(...own.filter(({ way }) => way === 'down').map(({ box }) => box.y0)) : block.rtl ? Math.max(x1, ...column.map(({ box }) => box.x1)) - x1 : x0 - Math.min(x0, ...column.map(({ box }) => box.x0))) / body;
        block.within = [edges[page % 2][0], edges[page % 2][1] - edges[page % 2][0]];
        if (inset > 0.5 && !block.align && block.type !== 'figure' && !(block.type === 'table' && !block.plain)) { block.left = Math.round(10 * inset) / 10; block.leftPct = Math.round(1000 * inset * body / block.within[1]) / 10; }
    }
    // The empty paper above a block: what is usual in this book is the reader's own setting, what is more stays as it is printed.
    const inner = blocks.filter(({ type }) => type !== 'aside'), sheets = [...Map.groupBy(inner, ({ page }) => page).values()], tops = sheets.map(own => Math.min(...own.map(({ box }) => box.y0))), head = median(tops), gaps = new Map();
    sheets.forEach((own, n) => own.forEach((block, i) => {
        const { y0 } = block.box, over = own.slice(0, i).filter(({ box }) => box.y0 < y0).map(({ box }) => box.y1);
        gaps.set(block, (over.length ? y0 - Math.max(...over) : i ? 0 : tops[n] - head) / body);
    }));
    const kindOf = ({ type }) => type === 'heading', usualGap = new Map([true, false].map(kind => [kind, Math.max(0, median(sheets.flatMap(own => own.slice(1)).filter(block => kindOf(block) === kind).map(block => gaps.get(block))))]));
    for (const block of blocks) {
        const more = block.way || !gaps.has(block) || !body ? 0 : gaps.get(block) - (block === sheets.find(([first]) => first.page === block.page)[0] ? 0 : usualGap.get(kindOf(block)));
        block.space = Math.round(100 * ((block.type === 'heading' ? 1.6 : 0.75) + (more > 0.7 ? more : 0))) / 100;
    }
    // Printed rows keep the height of their line and the white space above it, measured in the book's ems.
    const printedRow = (block, above) => {
        if (!body) return;
        const { y0, y1 } = block.box;
        const height = (y1 - y0) / body;
        if (height > 0) {
            const size = sizeOf([{ lines: sourceLines.get(block) }]) / body;
            if (size > 0) block.size = size;
            block.lineHeight = height;
            if (above !== undefined) block.space = Math.max(0, (y0 - above) / body);
            delete block.goesOn;
        }
    };
    for (const sheet of sheets) {
        const [edge, right] = edges[sheet[0].page % 2];
        for (const [, group] of Map.groupBy(sheet.filter(block => block.colGroup), block => block.colGroup)) {
            const columns = Map.groupBy(group, block => block.column);
            if (columns.size < 2) {
                for (const block of group) { delete block.column; delete block.colGroup; }
                continue;
            }
            const top = Math.min(...group.map(block => block.box.y0)), bottom = Math.max(...group.map(block => block.box.y1));
            const bounds = [...columns.values()].map(rows => ({
                rows, left: Math.min(...rows.map(block => block.box.x0)), right: Math.max(...rows.map(block => block.box.x1)),
                top: Math.min(...rows.map(block => block.box.y0)), bottom: Math.max(...rows.map(block => block.box.y1))
            }));
            const rtl = bounds[0].left > bounds.at(-1).left;
            const tracks = bounds.flatMap(({ left, right }, i) => {
                const next = bounds[i + 1], width = right - left;
                return next ? [width, rtl ? left - next.right : next.left - right] : [width];
            });
            const align = bounds.map(col => body && col.top - top > 0.7 * body && bottom - col.bottom < col.top - top ? 'end' : 'start');
            const share = value => Math.max(0, Math.round(1000 * value / (right - edge)) / 10);
            group[0].grid = { tracks, rtl, inset: [share(Math.min(...bounds.map(({ left }) => left)) - edge), share(right - Math.max(...bounds.map(({ right }) => right)))], ...(align.includes('end') && { align }) };
            const singleRow = group.length === bounds.length && bounds.every(col => col.rows.length === 1 && sourceLines.get(col.rows[0])?.length === 1);
            bounds.forEach(({ rows, left, right: colRight }, ci) => {
                const singleLines = rows.every(block => sourceLines.get(block)?.length === 1), span = colRight - left;
                const flushRight = !rtl && singleRow && ci === bounds.length - 1 && right - colRight < 1.5 * body;
                let above = top;
                rows.forEach((block, ri) => {
                    if (span > 0) block.within = [left, span];
                    if (block.type !== 'figure' && !(block.type === 'table' && !block.plain)) {
                        const shift = rtl ? colRight - block.box.x1 : block.box.x0 - left;
                        const inset = body ? shift / body : 0;
                        if (inset > 0.2) { block.left = Math.round(inset * 100) / 100; if (span > 0) block.leftPct = Math.round(1000 * shift / span) / 10; }
                        else { delete block.left; delete block.leftPct; }
                    } else { delete block.left; delete block.leftPct; }
                    if (singleLines) {
                        printedRow(block, above);
                        above = block.box.y1;
                    } else if (!ri && align[ci] === 'start') {
                        block.space = 0;
                    }
                    if (flushRight) block.align = 'right';
                    else delete block.align;
                });
            });
        }
        // Group contiguous single-line non-column blocks and mark genuinely centred bands (e.g. Cover, Contents, Epigraphs).
        const bands = [];
        for (const block of sheet) {
            const candidate = !block.column && !flowed.has(block) && !block.way && !block.lying && !block.tilt && (block.type === 'paragraph' || block.type === 'heading');
            if (candidate) { if (!bands.at(-1)?.open) bands.push({ open: true, blocks: [] }); bands.at(-1).blocks.push(block); }
            else if (bands.at(-1)) bands.at(-1).open = false;
        }
        for (const { blocks: band } of bands) {
            const bandLines = band.flatMap(block => sourceLines.get(block) || []);
            const centred = centredLines(bandLines);
            let above;
            for (const block of band) {
                if (centred) { block.align = 'center'; delete block.left; }
                if (block.align === 'center' && sourceLines.get(block)?.length === 1) {
                    printedRow(block, above);
                    above = block.box.y1;
                } else above = undefined;
            }
        }
    }
    // Pictures and tables take the place and the width they are printed in, as shares of the text around them.
    for (const block of blocks) {
        const { within, box: { x0, x1 }, type, way } = block;
        if ((type === 'figure' || type === 'table' && !block.plain) && within) {
            const [from, to] = [x0, x1].map(x => Math.min(100, Math.max(0, Math.round(1000 * (x - within[0]) / within[1]) / 10)));
            block.share = [way ? 0 : from, Math.round(10 * (to - from)) / 10];
        }
        delete block.within;
    }
    return { blocks, doubts };
}

/** The blocks with every paragraph whole that a page's end had cut, for a book without those pages. */
export function joinPages(blocks) {
    const out = [];
    for (const block of blocks) {
        const before = block.goesOn && out.findLast(({ type }) => type === 'paragraph'), last = before && before.inlines.at(-1);
        if (!before) { out.push(block); continue; }
        const inlines = [...before.inlines.slice(0, -1), /-$/u.test(last.text) ? { ...last, text: last.text.slice(0, -1) } : { ...last, text: `${last.text} ` }, ...block.inlines];
        out[out.indexOf(before)] = { ...before, inlines };
    }
    return out.map((block, i) => ({ ...block, start: !i }));
}
