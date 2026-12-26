// What the parts of a page are, told from what the PDF itself holds: its lines, their sizes and fonts, the pictures and the drawn
// lines. The same regions the layout model would give, so that one builder serves both. Nothing is thrown away: a line that is
// nothing special is text.
import { OPS } from './pdf.mjs';
import { centredLines, orderLines } from './flow.mjs';
import { apply, median, multiply } from './geometry.mjs';

const BULLET = /^(?:[•◦▪■●○‣–-]|\(?(?:\d{1,3}|\p{L})[.)])\s/u, LEADER = /[.·…\s]{6,}(?:\d{1,4}|[ivxlcdm]{1,7})$/iu;
const box4 = ({ x0, y0, x1, y1 }) => [x0, y0, x1, y1], inside = (box, [x0, y0, x1, y1]) => { const x = (x0 + x1) / 2, y = (y0 + y1) / 2; return x > box[0] && x < box[2] && y > box[1] && y < box[3]; };
const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** Whether a PDF.js DrawOPS path bends or runs askew (curves or diagonals, unlike table rules and frames). */
function shapedPath(buf, matrix) {
    if (!buf) return false;
    const [a, b, c, d] = matrix;
    let x = 0, y = 0, sx = 0, sy = 0;
    const skew = (nx, ny) => { const dx = nx - x, dy = ny - y; return Math.abs(a * dx + c * dy) > 1 && Math.abs(b * dx + d * dy) > 1; };
    for (let i = 0; i < buf.length;) {
        const op = buf[i++];
        if (op === 0) { x = sx = buf[i++]; y = sy = buf[i++]; }
        else if (op === 1) { const nx = buf[i++], ny = buf[i++]; if (skew(nx, ny)) return true; x = nx; y = ny; }
        else if (op === 2 || op === 3) return true;
        else if (op === 4) { if (skew(sx, sy)) return true; x = sx; y = sy; }
        else break;
    }
    return false;
}

/** Everything the page paints besides letters, in pixels of `viewport`: { images, strokes, unseen }; `unseen` when its letters are not painted, but only lie there to be found. */
export async function paintedOn(page, viewport) {
    const { fnArray, argsArray } = await page.getOperatorList(), images = [], strokes = [], stack = [];
    let matrix = viewport.transform, mode = 0, seen = false;
    fnArray.forEach((operator, i) => {
        const args = argsArray[i];
        if (operator === OPS.setTextRenderingMode) [mode] = args; else if (operator === OPS.showText) seen ||= mode !== 3;
        if (operator === OPS.save) stack.push(matrix);
        else if (operator === OPS.restore || operator === OPS.paintFormXObjectEnd) matrix = stack.pop() || matrix;
        else if (operator === OPS.transform) matrix = multiply(matrix, args);
        else if (operator === OPS.paintFormXObjectBegin) { stack.push(matrix); if (args[0]) matrix = multiply(matrix, args[0]); }
        else if ([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].includes(operator)) images.push(box4(apply(matrix, { x0: 0, y0: 0, x1: 1, y1: 1 })));
        else if (operator === OPS.constructPath && args[0] !== OPS.endPath && args[2]) {
            const [x0, y0, x1, y1] = args[2], box = box4(apply(matrix, { x0, y0, x1, y1 }));
            if (box.every(Number.isFinite)) {
                if (args[0] === OPS.fill || args[0] === OPS.eoFill) box.filled = true;
                if (shapedPath(args[1]?.[0], matrix)) box.shaped = true;
                strokes.push(box);
            }
        }
    });
    return { images, strokes, unseen: !seen };
}

const area = ([x0, y0, x1, y1]) => (x1 - x0) * (y1 - y0);
const whole = (box, page) => area(box) > 0.8 * page.width * page.height;
/** What a page draws besides its letters. Over words that are not painted the letters are drawn shapes: one that lies where a line is, or filled letter shapes on a text row, is that line's. */
function drawings({ painted, lines }, body) {
    if (!painted.unseen) return painted;
    return {
        ...painted,
        strokes: painted.strokes.filter(stroke => {
            if (lines.some(({ box }) => inside(box, stroke) && area(stroke) <= area(box))) return false;
            if (!stroke.filled || !stroke.shaped) return true;
            const high = stroke[3] - stroke[1], mid = (stroke[1] + stroke[3]) / 2;
            const row = lines.filter(({ box }) => {
                const lh = Math.max(box[3] - box[1], body);
                return high <= 1.35 * lh && mid >= box[1] - 0.25 * lh && mid <= box[3] + 0.25 * lh && stroke[0] <= box[2] + body && stroke[2] >= box[0] - body;
            });
            return !(row.length && stroke[0] >= Math.min(...row.map(({ box }) => box[0])) - body && stroke[2] <= Math.max(...row.map(({ box }) => box[2])) + body);
        })
    };
}
/** Painted things that touch are one: a drawing, a frame or a table. */
function clusters({ images, strokes }, em, page, paper) {
    const found = [];
    for (const [kind, list] of [['image', images], ['stroke', strokes]]) for (const box of list) if (!whole(box, page) || kind === 'image' && !paper) {
        let own = { box, images: kind === 'image' ? 1 : 0, strokes: kind === 'image' ? [] : [box] };
        for (let i = found.length - 1; i >= 0; i -= 1) { const other = found[i], d = 0.5 * em; if (own.box[0] - d < other.box[2] && other.box[0] - d < own.box[2] && own.box[1] - d < other.box[3] && other.box[1] - d < own.box[3]) { own = { box: join(own.box, other.box), images: own.images + other.images, strokes: [...other.strokes, ...own.strokes] }; found.splice(i, 1); } }
        found.push(own);
    }
    return found;
}
/** Where lines are drawn, side by side ones once. */
const steps = (values, em) => values.sort((a, b) => a - b).filter((value, i, all) => !i || value - all[i - 1] > 0.5 * em);

/** `pages`: [{ width, height, lines, painted }]; gives every page its `regions`, measured against the whole book. */
export function findRegions(pages) {
    const all = pages.flatMap(({ lines }) => lines), sizes = new Map();
    for (const { size, text } of all) sizes.set(Math.round(4 * size), (sizes.get(Math.round(4 * size)) || 0) + text.length);
    const body = ([...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] || 0) / 4, every = (line, look) => line.words.every(word => word[look]), bold = all.filter(line => every(line, 'bold')).length > all.length / 2;
    // A picture as large as the page is the paper where most pages have one, or where the words over it are not painted; by itself it is a picture.
    const covered = pages.filter(page => page.painted.images.some(box => whole(box, page)) && !page.painted.unseen).length > pages.length / 2;
    for (const page of pages) {
        const regions = [], free = new Set(page.lines);
        // A small mark drawn before a line, not written, is its bullet.
        const painted = clusters(drawings(page, body), body, page, covered || page.painted.unseen).filter(({ box }) => {
            const [x0, y0, x1, y1] = box, wide = x1 - x0, high = y1 - y0, line = !page.lines.some(line => inside(line.box, box)) && page.lines.find(({ box: at, rtl, turned }) => { const gap = rtl ? x0 - at[2] : at[0] - x1; return !turned && (y0 + y1) / 2 > at[1] && (y0 + y1) / 2 < at[3] && gap > 0 && gap < 1.5 * body; });
            if (!line || Math.max(wide, high) > 0.7 * body || Math.max(wide, high) > 2 * Math.min(wide, high)) return true;
            const { size, font, face } = line.words[0];
            line.words.unshift({ text: '•', score: 1, box, size, font, face }); line.text = `• ${line.text}`; line.box = join(line.box, box);
            return false;
        });
        for (const { box, images, strokes } of painted) {
            const held = page.lines.filter(line => inside(box, line.box)), high = strokes.filter(([x0, y0, x1, y1]) => y1 - y0 > body), wide = strokes.filter(([x0, y0, x1, y1]) => x1 - x0 > body);
            const xs = steps(high.flatMap(([x0, , x1]) => [x0, x1]), body), ys = steps(wide.flatMap(([, y0, , y1]) => [y0, y1]), body);
            const shaped = strokes.some(stroke => stroke.shaped), tol = 0.5 * body;
            // Drawn columns and rows with words in them are a table: straight axis-aligned rules closed across every column, never curves, diagonals, or separated boxes.
            const closedTop = xs.slice(1).every((x, i) => strokes.some(([x0, y0, x1]) => x0 < (xs[i] + x) / 2 && x1 > (xs[i] + x) / 2 && Math.abs(y0 - ys[0]) < body));
            const grid = !images && !shaped && xs.length > 2 && ys.length > 2 && held.length > 2 && strokes.length > 3 && closedTop && strokes.every(([x0, y0, x1, y1]) => xs.some(x => Math.abs(x - x0) < body) || ys.some(y => Math.abs(y - y0) < body));
            // A plain frame, shaded row backing, or underline beneath upright words (no curves, diagonals, angled labels, or interior dividing strokes) is text, not a picture.
            const frame = !grid && !images && held.length && !shaped && held.every(line => !line.turned) && strokes.every(stroke => {
                const [x0, y0, x1, y1] = stroke;
                const edge = (Math.abs(x0 - box[0]) < tol || Math.abs(x1 - box[2]) < tol) && x1 - x0 < tol
                    || (Math.abs(y0 - box[1]) < tol || Math.abs(y1 - box[3]) < tol) && y1 - y0 < tol
                    || Math.abs(x0 - box[0]) < tol && Math.abs(x1 - box[2]) < tol && Math.abs(y0 - box[1]) < tol && Math.abs(y1 - box[3]) < tol;
                const underline = stroke.filled && y1 - y0 < 0.3 * body && held.some(({ box: at }) => Math.abs((y0 + y1) / 2 - at[3]) < 0.4 * body && x0 >= at[0] - tol && x1 <= at[2] + tol);
                return edge || underline || stroke.filled && Math.abs(x0 - box[0]) < tol && Math.abs(x1 - box[2]) < tol && y1 - y0 >= 0.3 * body;
            });
            if (!grid && !images && (frame || box[2] - box[0] < 2 * body || box[3] - box[1] < 2 * body)) continue;
            regions.push({ label: grid ? 'grid' : 'image', box, ...(grid && { xs, ys }), first: Math.min(...held.map(line => page.lines.indexOf(line))) });
            for (const line of held) free.delete(line);
        }
        // Sideways edge labels on an upright page stand beside the flow, not as columns that slice neighbouring paragraphs.
        const sideways = line => Math.abs(Math.abs(line.turn) - Math.PI / 2) < 0.1 && !line.stands;
        const upright = [...free].some(line => !line.turned);
        const lying = upright ? [...free].filter(sideways) : [];
        for (const line of lying) free.delete(line);
        // Order free text lines together with drawn figures/tables so a figure or grid table cannot create a false full-width Y-gap across columns.
        const groups = [], ordered = orderLines([...free, ...regions]), lines = ordered.filter(item => !item.label);
        const wordGaps = lines.flatMap(({ words }) => words.slice(1).map((word, i) => Math.max(word.box[0] - words[i].box[2], words[i].box[0] - word.box[2]))).filter(gap => gap > 0);
        const space = median(wordGaps);
        // It hangs under the second word of the line before it, whose first is a number or a mark.
        const hangs = (from, to) => { if (!from?.words?.[1] || !to?.words || from.rtl !== to.rtl) return false; const start = to.rtl ? 2 : 0; return Math.abs(to.box[start] - from.words[1].box[start]) < 0.15 * to.size && /^[^\p{L}]{1,4}$/u.test(from.words[0].text); };
        const numberOf = ({ text }) => Number(/^\d{1,3}(?=[.)]?\s)/u.exec(text)?.[0] ?? NaN);
        // Lines of one size that follow each other are one stretch; one that stands around an axis from its first line to its last is centred, line by line.
        const centred = new Set();
        for (let from = 0, to; from < ordered.length; from = to) {
            const stretch = [ordered[from]];
            for (to = from + 1; to < ordered.length; to += 1) {
                const line = ordered[to], before = stretch.at(-1), step = line.box[1] - before.box[1];
                if (line.label || before.label || line.column || before.column || Math.abs(line.size - before.size) > 0.1 * line.size || step <= 0 || step > (stretch[1] ? 1.35 * (stretch[1].box[1] - stretch[0].box[1]) : 1.9 * line.size)) break;
                stretch.push(line);
            }
            if (centredLines(stretch)) for (const line of stretch) centred.add(line);
        }
        // Inside a multi-column group where most lines end short of their column edge (e.g. an index), keep each printed entry separate.
        const entryGroups = new Set();
        for (const [id, groupLines] of Map.groupBy(lines.filter(line => line.colGroup), line => line.colGroup)) {
            if (groupLines.some(line => every(line, 'mono') || BULLET.test(line.text)) || regions.some(region => region.colGroup === id)) continue;
            let shortCount = 0;
            for (const [, colLines] of Map.groupBy(groupLines, line => line.column)) {
                const far = colLines[0].rtl ? -1 : 1, end = colLines[0].rtl ? 0 : 2, start = (end + 2) % 4;
                const colEdge = far * Math.max(...colLines.map(({ box }) => far * box[end]));
                shortCount += colLines.filter((line, i) => {
                    const next = colLines[i + 1];
                    if (!next) return true;
                    const room = far * (colEdge - line.box[end]);
                    const nextWord = Math.abs(next.words[0].box[end] - next.words[0].box[start]);
                    return room > nextWord + (space || 0.25 * line.size) || Math.abs(next.box[start] - line.box[start]) > 0.15 * line.size;
                }).length;
            }
            if (shortCount > groupLines.length / 2) entryGroups.add(id);
        }
        const order = new Map(ordered.map((item, i) => [item, i]));
        for (const line of lines) {
            if (centred.has(line) || entryGroups.has(line.colGroup)) { groups.push({ lines: [line] }); continue; }
            const group = groups.at(-1), last = group?.lines.at(-1), em = line.size, end = line.turned ? 3 : line.rtl ? 0 : 2, start = (end + 2) % 4, far = line.rtl ? -1 : 1;
            const sameCol = last && last.colGroup === line.colGroup && last.column === line.column;
            // The right edge of lines at this size, orientation and column, so a large heading or neighbouring column does not widen it.
            const edge = far * Math.max(...lines.filter(other => other.turned === line.turned && (!line.colGroup || other.colGroup === line.colGroup && other.column === line.column) && Math.abs(other.size - em) < 0.1 * em).map(({ box }) => far * box[end]));
            const disjointX = last && (line.box[0] >= last.box[2] || last.box[0] >= line.box[2]);
            const beside = sameCol && disjointX && Math.abs((last.box[1] + last.box[3]) / 2 - (line.box[1] + line.box[3]) / 2) < 0.4 * em && (line.box[0] > last.box[2] || line.rtl && line.box[2] < last.box[0]);
            const step = last && (line.box[1] + line.box[3]) / 2 - (last.box[1] + last.box[3]) / 2, room = last && far * (edge - last.box[end]);
            const same = sameCol && !centred.has(last) && Math.abs(last.size - line.size) < 0.1 * em;
            // The next word would have found room: the line before was ended on purpose (unless it clearly continues mid-sentence onto a flush-left lowercase line).
            const continues = last && !/[.!?…:»”"')\]]$/u.test(last.text.trim()) && /^\p{Ll}/u.test(line.text.trim()) && Math.abs(line.box[start] - last.box[start]) < 0.15 * em;
            const first = line.words.find(({ text }) => /[\p{L}\p{N}]/u.test(text)) || line.words[0];   // (a dash goes with the word after it)
            const ended = last && !continues && !hangs(last, line) && room > Math.abs(first.box[end] - line.words[0].box[start]) + (space || 0.25 * em) && !every(line, 'mono') && !group.cells;
            // A flowing paragraph keeps one margin: flush left (or a first-line indent returning to that margin), never drifting inward or across columns.
            const overlapX = last && line.box[0] < group.lines[0].box[2] && line.box[2] > group.lines[0].box[0];
            const margin = last && (group.lines.length === 1
                ? hangs(last, line) || Math.abs(line.box[start] - last.box[start]) < 0.15 * em || far * (last.box[start] - line.box[start]) > em && far * (line.box[end] - last.box[end]) <= em
                : Math.abs(line.box[start] - group.lines[1].box[start]) < 0.15 * em);
            const flows = overlapX && (every(line, 'mono') || group.cells || margin || BULLET.test(group.lines[0].text));
            const linkOf = target => { const targets = new Set(target?.words?.map(word => word.linkPage || word.href).filter(Boolean)); return targets.size === 1 && target.words.every(word => word.linkPage || word.href) ? [...targets][0] : ''; };
            const linkSplit = last && (linkOf(last) || linkOf(line)) && linkOf(last) !== linkOf(line);
            const bullet = last && numberOf(line) === numberOf(group.lines[0]) + 1 || BULLET.test(line.text) && !(last && !/^[•◦▪■●○‣]\s/u.test(line.text) && !/[.!?…:]$/u.test(last.text.trim()) && !BULLET.test(group.lines[0].text));
            if (beside && same) { group.lines.push(line); group.cells = true; }
            else if (same && line.turned && last.turned && !ended && !linkSplit && Math.abs(line.box[0] - last.box[0]) < 2.2 * em) group.lines.push(line);
            else if (same && !line.turned && !last.turned && flows && step > 0 && step < (group.step ? 1.35 * group.step : 1.9 * em) && !ended && !bullet && !linkSplit && !(LEADER.test(line.text) !== LEADER.test(last.text))) { group.lines.push(line); group.step ||= step; }
            else groups.push({ lines: [line] });
        }
        // A single row of separated items (e.g. a left-and-right header) is not a multi-row table: keep each item separate so side-by-side layout places them where printed.
        const flatGroups = groups.flatMap(group => group.cells && group.lines.every(line => Math.abs((line.box[1] + line.box[3]) / 2 - (group.lines[0].box[1] + group.lines[0].box[3]) / 2) < 0.4 * group.lines[0].size) ? group.lines.map(line => ({ lines: [line] })) : [group]);
        for (const { lines } of flatGroups) {
            const [line] = lines, code = lines.every(line => every(line, 'mono')), large = median(lines.map(({ size }) => size)) / body, short = lines.length < 4 && lines.reduce((sum, { text }) => sum + text.length, 0) < 200;
            const linked = lines.every(entry => entry.words.length && entry.words.every(word => word.linkPage));
            const title = !linked && short && !code && !line.turned && !/^[•◦▪■●○‣]/u.test(line.text) && /\p{L}/u.test(line.text) && (large > 1.15 || !bold && large > 0.9 && lines.every(line => every(line, 'bold')));
            regions.push({ label: code ? 'algorithm' : title ? large > 1.6 ? 'doc_title' : 'paragraph_title' : linked || lines.every(({ text }) => LEADER.test(text)) ? 'content' : 'text', box: lines.map(({ box }) => box).reduce(join), first: order.get(line), lines, ...(line.column && { column: line.column, colGroup: line.colGroup }) });
        }
        // A picture or drawn table stands where XY-cut placed it (respecting columns), or after what stands above it.
        const parts = regions.filter(({ lines }) => lines);
        for (const picture of regions.filter(({ lines }) => !lines).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))) {
            const at = parts.findIndex(part => (order.get(part.lines?.[0] ?? part) ?? 0) > (order.get(picture) ?? Infinity));
            parts.splice(at < 0 ? parts.length : at, 0, picture);
        }
        // Words set sideways at the edge of an upright page stand beside what is printed next to them.
        const lies = ({ lines }) => lines?.every(sideways);
        const sideParts = [...parts.filter(lies), ...lying.map(line => ({ label: 'lying', box: line.box, lines: [line], turn: line.turn }))];
        for (const part of sideParts) { const atOld = parts.indexOf(part); if (atOld >= 0) parts.splice(atOld, 1); const at = parts.findIndex(({ box }) => box[3] > part.box[1]); parts.splice(at < 0 ? parts.length : at, 0, { ...part, label: 'lying', turn: part.lines[0].turn }); }
        page.regions = parts;
    }
}
