// From what the models say of a page's picture (reader.py) to the blocks of a document. The layout model has said what each region
// is, the recogniser what is written in it; here the two are only put together. What no region holds becomes a paragraph where it stands.
import { typeSize } from '../geometry.mjs';

const PICTURE = new Set(['image', 'chart', 'seal', 'table', 'formula']), ASIDE = new Set(['header', 'footer', 'number']);   // tables and formulas are shown as they are printed
const LIES = { 1: 'lies-up', 2: 'over', 3: 'lies-down' };   // how a page is printed that is set upright by so many quarter turns to the right
const SURE = 0.5, LEAN = 0.06, LEAN_LETTER = 0.09, COLOURED = 70, EDGE = 5,   // (pixels) the model's box ends on a picture's outermost line
    HEAVY = 1.2,   // a letter by itself shows its lean less surely than a word
     SLANTED = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u,   // the scripts that have italics
    BULLET = /^[•◦▪■●○‣]\s*/u;

const middle = ([x0, y0, x1, y1]) => [(x0 + x1) / 2, (y0 + y1) / 2];
const holds = (box, inner) => { const [x, y] = middle(inner); return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]; };
const size = ([x0, y0, x1, y1]) => (x1 - x0) * (y1 - y0);
const median = values => { const sorted = [...values].sort((a, b) => a - b), half = sorted.length / 2; return sorted.length ? (sorted[Math.ceil(half) - 1] + sorted[Math.floor(half)]) / 2 : 0; };

/** The side of the page a line stands nearer to; in the middle when both are about as far. */
const sideOf = ([x0, , x1], width) => Math.abs(x0 - (width - x1)) < 0.1 * width ? 'center' : x0 < width - x1 ? 'left' : 'right';
/** Lines side by side are one row; lines that run down the page are read as the file has them. */
function rowsOf(lines) {
    const rows = [];
    if (lines.filter(line => line.turned).length > lines.length / 2) return [...lines].sort((a, b) => b.box[2] - a.box[2]).map(line => ({ box: line.box, lines: [line], turned: true }));
    for (const line of [...lines].sort((a, b) => a.box[1] - b.box[1])) {
        const row = rows.find(({ box }) => Math.min(box[3], line.box[3]) - Math.max(box[1], line.box[1]) > 0.5 * Math.min(box[3] - box[1], line.box[3] - line.box[1]));
        if (row) { row.lines.push(line); row.box = [Math.min(row.box[0], line.box[0]), Math.min(row.box[1], line.box[1]), Math.max(row.box[2], line.box[2]), Math.max(row.box[3], line.box[3])]; } else rows.push({ box: line.box, lines: [line] });
    }
    for (const row of rows) row.lines.sort((a, b) => a.rtl && b.rtl ? b.box[0] - a.box[0] : a.box[0] - b.box[0]);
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
/** The words of a line with their looks and whether a space stands before them, as the recogniser wrote it. */
function wordsOf(line) {
    let at = 0;
    return line.words.map(word => {
        const from = line.text.indexOf(word.text, at), found = from < 0 ? at : from, spaced = /\s/u.test(line.text.slice(at, found)) || !at;
        at = found + word.text.length;
        return { ...word, spaced };
    });
}
/** Text with its looks; `kept` keeps its lines as they are printed. A word of one or two letters leans as its picture says only when that is plain; its weight goes with its neighbours. */
function inlinesOf(rows, usual, black, kept = false) {
    const words = rows.flatMap(row => row.lines.flatMap(wordsOf)), runs = [];
    const letters = ({ text }) => text.match(/\p{L}/gu)?.length || 0, heavy = words.map(word => letters(word) > 2 && word.stroke > HEAVY * usual);
    words.forEach((word, i) => {
        // A short word or a number is as heavy as the word before it.
        const bold = word.bold || (heavy[i] ||= letters(word) < 3 && word.stroke > HEAVY * usual && Boolean(heavy[i - 1])), italic = word.italic || SLANTED.test(word.text) && word.lean >= (letters(word) > 1 ? LEAN : LEAN_LETTER);
        const first = i > 0 && rows.some(row => row.lines[0].words[0]?.box === word.box);
        if (first && kept) runs.push({ br: true, text: '\n' });
        // A word with its reading above it is one thing.
        if (word.under) { runs.findLast(run => run.ruby).text += word.text; return; }
        const last = runs.at(-1), hyphen = word.spaced && /[-\u00ad]$/u.test(last?.text || '') && first && /^\p{Ll}/u.test(word.text);
        if (hyphen) last.text = last.text.slice(0, -1);
        const colour = word.colour && letters(word) > 0 && far(word.colour, black) > COLOURED ? last?.colour && far(word.colour, last.colour) < COLOURED ? last.colour : word.colour : null;
        const text = `${word.spaced && runs.length && !hyphen && !last.br && !(DENSE.test(last.text.at(-1)) && DENSE.test(word.text[0])) ? ' ' : ''}${word.text}`;
        if (last && !last.br && Boolean(last.italic) === italic && Boolean(last.bold) === bold && (last.colour || null) === colour && last.script === word.script && !last.ruby && !word.ruby) last.text += text; else runs.push({ text, ...(italic && { italic }), ...(bold && { bold }), ...(colour && { colour }), ...(word.script && { script: word.script }), ...(word.ruby && { ruby: word.ruby }) });
    });
    return runs.map(({ colour, ...run }) => ({ ...run, ...(colour && { colour: hex(colour) }) }));
}
/** Rows of cells: the lines say where columns begin, and every word stands in the column it is printed in. */
function cellsOf(rows, inlines) {
    const near = median(rows.map(({ box }) => box[3] - box[1])), starts = [];
    for (const x of rows.flatMap(row => row.lines.map(({ box }) => box[0])).sort((a, b) => a - b)) if (!starts.length || x - starts.at(-1) > near) starts.push(x);
    return rows.map(row => {
        const cells = starts.map(() => ({ text: '', words: [] }));
        for (const line of row.lines) for (const word of wordsOf(line)) { const cell = cells[Math.max(0, starts.findLastIndex(x => word.box[0] >= x - near / 2))]; cell.text += (cell.text && (word.spaced || word === line.words[0]) ? ' ' : '') + word.text; cell.words.push(word); }
        return cells.map(cell => cell.words.length ? inlines([{ lines: [cell] }]) : []);
    });
}
/** Program text: every word stands in the column it is printed in. */
function codeOf(rows, box) {
    const words = rows.flatMap(row => row.lines.flatMap(line => line.words)), long = words.filter(({ text }) => text.length > 3), letter = median((long.length ? long : words).map(({ text, box: own }) => (own[2] - own[0]) / text.length)) || 1;
    const pitch = median(rows.slice(1).map((row, i) => row.box[1] - rows[i].box[1])), left = Math.min(box[2], ...rows.map(row => row.box[0]));
    return rows.map((row, i) => {
        let line = '';
        for (const { text, box: own } of row.lines) line = `${line.padEnd(Math.max(line.length + (line ? 1 : 0), Math.round((own[0] - left) / letter)))}${text}`;
        return (i && row.box[1] - rows[i - 1].box[1] > 1.6 * pitch ? '\n' : '') + line;
    }).join('\n');
}

/** `pages`: [{ page, width, height, lines, regions }]. Gives { blocks, doubts }. Everything that was read is in the blocks; `doubts` only lists
 * what the recogniser was not sure of. */
export function buildScan(pages) {
    const blocks = [], doubts = [], rows = new Map(pages.map(({ page, lines }) => [page, rowsOf(lines)]));
    const usual = median(pages.flatMap(({ lines }) => lines.flatMap(({ words }) => words.map(({ stroke }) => stroke).filter(Boolean)))),
        body = median(pages.flatMap(({ lines, regions }) => lines.filter(line => regions.some(({ label, box }) => label === 'text' && holds(box, line.box))).flatMap(({ words }) => words.map(typeSize).filter(Boolean)))),
        colours = pages.flatMap(({ lines }) => lines.flatMap(({ words }) => words.map(({ colour }) => colour).filter(Boolean))), black = [0, 1, 2].map(i => median(colours.map(colour => colour[i])));   // the colour most of the text is printed in
    const running = repeated(pages, rows, body);
    // Where the book's text begins and ends.
    const filled = pages.filter(({ lines }) => lines.length), edge = median(filled.map(({ lines }) => Math.min(...lines.map(({ box }) => box[0])))), right = median(filled.map(({ lines }) => Math.max(...lines.map(({ box }) => box[2]))));
    for (const { page, width, turn, regions: found, lines } of pages) {
        const regions = found.filter(region => !(region.label === 'formula' && found.some(other => other !== region && other.label === 'text' && holds(other.box, region.box))));   // a formula inside a paragraph is part of it
        const taken = new Set(), down = lines.filter(line => line.turned).length > lines.length / 2;
        for (const { text, score } of lines) if (score < SURE) doubts.push({ page, text, score });
        // A line belongs to the smallest region that holds it.
        const own = new Map(regions.map(region => [region, []]));
        const heads = rows.get(page).flatMap(row => row.lines.some(line => running.has(line)) ? [{ label: 'header', box: row.box, rows: [row] }] : []);
        for (const { rows: [{ lines: own }] } of heads) for (const line of own) taken.add(line);
        for (const line of lines.filter(one => !taken.has(one))) { const home = regions.find(region => region.lines?.includes(line)) || regions.filter(({ box, lines: named }) => !named && holds(box, line.box)).sort((a, b) => size(a.box) - size(b.box))[0]; if (home) { own.get(home).push(line); taken.add(line); } }
        // Rows that no region holds stand together while they follow each other with cells side by side.
        const loose = rowsOf(lines.filter(line => !taken.has(line))).reduce((groups, row) => { const last = groups.at(-1), before = last?.at(-1); if (before && row.lines.length > 1 && before.lines.length > 1 && row.box[1] - before.box[3] < row.box[3] - row.box[1]) last.push(row); else groups.push([row]); return groups; }, []);
        const parts = [...regions, ...heads, ...loose.map(rows => ({ label: 'text', box: [Math.min(...rows.map(({ box }) => box[0])), rows[0].box[1], Math.max(...rows.map(({ box }) => box[2])), rows.at(-1).box[3]], rows }))];
        // The model gives the regions in the order they are read; what it left out goes where it stands.
        for (const part of parts.splice(regions.length)) { const at = parts.findIndex(({ box, label }) => !ASIDE.has(label) && box[1] > part.box[1]); parts.splice(at < 0 ? parts.length : at, 0, part); }
        // Columns that run down the page are read from the right.
        if (down) { const first = part => Math.min(...(part.rows || rowsOf(own.get(part))).flatMap(row => row.lines.map(line => line.turned ? width - line.box[2] : line.box[1] < width / 5 ? -1 : width))); parts.sort((a, b) => first(a) - first(b)); }
        for (const region of parts) {
            const { label, box } = region, written = region.rows || rowsOf(own.get(region)), [x0, y0, x1, y1] = box, way = LIES[turn] || down && written.length && written.every(row => row.turned) && 'down', block = { id: `b${blocks.length + 1}`, page, box: { x0, y0, x1, y1 }, ...(way && { way }) }, before = blocks.findLast(({ type }) => type !== 'aside');
            if (ASIDE.has(label)) {
                // Each stands at the side of the page it is printed on.
                for (const line of written.flatMap(row => row.lines)) blocks.push({ ...block, id: `b${blocks.length + 1}`, type: 'aside', align: sideOf(line.box, width), inlines: inlinesOf([{ lines: [line] }], usual, black) });
                continue;
            }   // written, but no part of what is read on
            if (PICTURE.has(label)) {
                // It reaches as far as the words that are printed in it.
                const inner = [box, ...written.map(row => row.box)], most = (reach, at) => reach(...inner.map(one => one[at]));
                blocks.push({ ...block, box: { x0: Math.max(0, most(Math.min, 0) - EDGE), y0: Math.max(0, most(Math.min, 1) - EDGE), x1: most(Math.max, 2) + EDGE, y1: most(Math.max, 3) + EDGE, side: sideOf(box, width) }, type: 'figure', ...(label === 'formula' && { kind: 'formula-picture' }), text: written.flatMap(row => row.lines.map(({ text }) => text)) });
                continue;
            }
            if (!written.length) continue;
            if (label === 'grid') {   // the drawn lines say which cell a word is in
                const at = (steps, value) => Math.max(0, Math.min(steps.length - 2, steps.findLastIndex(step => step <= value))), cells = region.ys.slice(1).map(() => region.xs.slice(1).map(() => []));
                for (const line of written.flatMap(row => row.lines)) for (const [column, words] of Map.groupBy(wordsOf(line), word => at(region.xs, middle(word.box)[0]))) cells[at(region.ys, middle(line.box)[1])][column].push({ text: words.map(word => word.text).join(' '), words });
                if (written.some(row => row.lines[0].rtl)) for (const row of cells) row.reverse();
                blocks.push({ ...block, type: 'table', rows: cells.filter(row => row.some(cell => cell.length)).map(row => row.map(cell => cell.length ? inlinesOf(cell.map(line => ({ lines: [line] })), usual, black) : [])) }); continue;
            }
            if (label === 'lying' || label === 'aside_text' && written[0].turned && !down) { blocks.push({ ...block, type: 'paragraph', align: x0 + x1 < width ? 'left' : 'right', lying: region.turn < 0 ? 'up' : 'down', inlines: inlinesOf(written, usual, black) }); continue; }
            // (A little more or less is the measure's own error.)
            const measured = Math.round(10 * sizeOf(written) / body) / 10;
            if (/title/u.test(label) || Math.abs(measured - 1) > 0.2) block.size = measured;
            if (label === 'text' && written.length > 1 && !written[0].turned && written.every(row => row.lines.length > 1)) { blocks.push({ ...block, type: 'table', plain: true, rows: cellsOf(written, rows => inlinesOf(rows, usual, black)) }); continue; }
            // Printed around the middle of the page or of its text, where no other line begins (two lines of a title may be as long).
            const em = sizeOf(written), side = written.some(row => row.lines[0].rtl) ? 2 : 0, held = new Set(written.flatMap(row => row.lines));
            const shares = row => lines.some(line => !row.lines.includes(line) && (written.length > 2 || !held.has(line)) && Math.abs(line.box[side] - row.box[side]) < 0.3 * em);
            const centred = written.filter(shares).length <= written.length / 3 && [width / 2, (edge + right) / 2].some(centre => written.every(({ box: [from, , to] }) => Math.abs((from + to) / 2 - centre) < 0.4 * em));
            if (centred && way !== 'down') block.align = 'center';
            if (written.some(row => row.lines[0].rtl)) block.rtl = true;
            const inlines = label === 'algorithm' ? null : inlinesOf(written, usual, black, centred), text = inlines?.map(run => run.text).join('') || '';
            if (label === 'content') for (const row of written) {
                const said = inlinesOf([row], usual, black), last = said.at(-1), [, dots = '', number = ''] = /([\s.·…]{4,})(\S{1,6})$/u.exec(last.text) || [];
                if (number) last.text = last.text.slice(0, -(dots + number).length);
                blocks.push({ ...block, id: `b${blocks.length + 1}`, ...(number ? { type: 'entry', number, inset: [Math.max(0, Math.round((row.box[0] - x0) / body * 10) / 10), 0] } : { type: 'paragraph' }), inlines: said });
            }
            else if (label === 'algorithm') blocks.push({ ...block, type: 'code', text: codeOf(written, box) });
            else if (label === 'figure_title' && before?.type === 'figure' && before.page === page && !before.caption) before.caption = inlines;
            else if (label === 'doc_title' || label === 'paragraph_title') blocks.push({ ...block, type: 'heading', level: label === 'doc_title' ? 1 : 3, inlines });
            else if (BULLET.test(text)) { inlines[0].text = inlines[0].text.replace(BULLET, ''); blocks.push({ ...block, type: 'item', marker: '•', depth: 0, inlines: inlines.filter(run => run.text.trim()) }); }
            // A paragraph that broke off at the end of a page goes on; its words stay on the page they are printed on.
            else if (before?.type === 'paragraph' && !before.lying && before.page === page - 1 && /[\p{Ll},\-\u00ad]$/u.test(before.inlines.at(-1).text) && /^\p{Ll}/u.test(text)) {
                before.inlines.at(-1).text = before.inlines.at(-1).text.replace(/\u00ad$/u, '-');
                blocks.push({ ...block, type: 'paragraph', goesOn: true, inlines });
            }
            else blocks.push({ ...block, type: 'paragraph', inlines });
        }
    }
    // Every block stands as far in as it is printed: from the left edge of its page's text, or of its column where blocks stand side by side.
    for (const own of Map.groupBy(blocks.filter(({ type }) => type !== 'aside'), ({ page }) => page).values()) for (const block of own) {
        const { x0, y0, y1 } = block.box, column = own.filter(({ box, align }) => align !== 'center' && box.x1 > x0 && box.x0 < block.box.x1 && !own.some(other => other.box.x1 <= x0 && other.box.y0 < y1 && other.box.y1 > y0 && box.x0 < other.box.x1));
        const inset = (block.way === 'down' ? y0 - Math.min(...own.filter(({ way }) => way === 'down').map(({ box }) => box.y0)) : x0 - Math.min(x0, ...column.map(({ box }) => box.x0))) / body;
        if (inset > 0.5 && !block.align && !block.rtl && !(block.type === 'figure' && block.box.side !== 'left')) block.left = Math.round(10 * inset) / 10;
    }
    for (const block of blocks) block.space = block.type === 'heading' ? 1.6 : 0.75;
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
