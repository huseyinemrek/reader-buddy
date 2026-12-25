// What the parts of a page are, told from what the PDF itself holds: its lines, their sizes and fonts, the pictures and the drawn
// lines. The same regions the layout model would give, so that one builder serves both. Nothing is thrown away: a line that is
// nothing special is text.
import { OPS } from './pdf.mjs';
import { centredLines, orderLines } from './flow.mjs';
import { apply, median, multiply } from './geometry.mjs';

const BULLET = /^(?:[•◦▪■●○‣–-]|\(?(?:\d{1,3}|\p{L})[.)])\s/u, LEADER = /[.·…\s]{6,}\S{1,6}$/u;
const box4 = ({ x0, y0, x1, y1 }) => [x0, y0, x1, y1], inside = (box, [x0, y0, x1, y1]) => { const x = (x0 + x1) / 2, y = (y0 + y1) / 2; return x > box[0] && x < box[2] && y > box[1] && y < box[3]; };
const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** Everything the page paints besides letters, in pixels of `viewport`: { images, strokes }. */
export async function paintedOn(page, viewport) {
    const { fnArray, argsArray } = await page.getOperatorList(), images = [], strokes = [], stack = [];
    let matrix = viewport.transform;
    fnArray.forEach((operator, i) => {
        const args = argsArray[i];
        if (operator === OPS.save) stack.push(matrix);
        else if (operator === OPS.restore || operator === OPS.paintFormXObjectEnd) matrix = stack.pop() || matrix;
        else if (operator === OPS.transform) matrix = multiply(matrix, args);
        else if (operator === OPS.paintFormXObjectBegin) { stack.push(matrix); if (args[0]) matrix = multiply(matrix, args[0]); }
        else if ([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].includes(operator)) images.push(box4(apply(matrix, { x0: 0, y0: 0, x1: 1, y1: 1 })));
        else if (operator === OPS.constructPath && args[0] !== OPS.endPath && args[2]) { const [x0, y0, x1, y1] = args[2], box = box4(apply(matrix, { x0, y0, x1, y1 })); if (box.every(Number.isFinite)) strokes.push(box); }
    });
    return { images, strokes };
}

/** Painted things that touch are one: a drawing, a frame or a table. */
function clusters({ images, strokes }, em, page) {
    const whole = ([x0, y0, x1, y1]) => (x1 - x0) * (y1 - y0) > 0.8 * page.width * page.height;   // the paper itself
    const found = [];
    for (const [kind, list] of [['image', images], ['stroke', strokes]]) for (const box of list) if (!whole(box)) {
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
    for (const page of pages) {
        const regions = [], free = new Set(page.lines);
        for (const { box, images, strokes } of clusters(page.painted, body, page)) {
            const held = page.lines.filter(line => inside(box, line.box)), high = strokes.filter(([x0, y0, x1, y1]) => y1 - y0 > body), wide = strokes.filter(([x0, y0, x1, y1]) => x1 - x0 > body);
            const xs = steps(high.flatMap(([x0, , x1]) => [x0, x1]), body), ys = steps(wide.flatMap(([, y0, , y1]) => [y0, y1]), body);
            // Drawn columns and rows with words in them are a table; a frame or a line around words is no picture.
            const grid = !images && xs.length > 2 && ys.length > 2 && held.length > 2 && strokes.length > 3 && strokes.every(([x0, y0, x1, y1]) => xs.some(x => Math.abs(x - x0) < body) || ys.some(y => Math.abs(y - y0) < body));
            // Words that begin under each other in a frame are text; words strewn over it are a drawing's.
            const strewn = held.filter(line => !held.some(other => other !== line && Math.abs(other.box[0] - line.box[0]) < 0.3 * body)).length > held.length / 2 && held.length > 2;
            if (!grid && !images && (held.length && strokes.length < 4 && !strewn || box[2] - box[0] < 2 * body || box[3] - box[1] < 2 * body)) continue;
            regions.push({ label: grid ? 'grid' : 'image', box, ...(grid && { xs, ys }), first: Math.min(...held.map(line => page.lines.indexOf(line))) });
            for (const line of held) free.delete(line);
        }
        // Order free text lines together with drawn figures/tables so a figure or grid table cannot create a false full-width Y-gap across columns.
        const groups = [], ordered = orderLines([...free, ...regions]), lines = ordered.filter(item => !item.label);
        const wordGaps = lines.flatMap(({ words }) => words.slice(1).map((word, i) => Math.max(word.box[0] - words[i].box[2], words[i].box[0] - word.box[2]))).filter(gap => gap > 0);
        const space = median(wordGaps);
        const centred = new Set();
        const upright = line => line && !line.label && !line.column && !line.turned;
        const wraps = (from, to) => {
            if (!upright(from) || !upright(to) || from.rtl !== to.rtl || Math.abs(from.size - to.size) >= 0.1 * to.size) return false;
            const em = to.size, end = to.rtl ? 0 : 2, start = (end + 2) % 4, far = to.rtl ? -1 : 1;
            const step = (to.box[1] + to.box[3]) / 2 - (from.box[1] + from.box[3]) / 2;
            if (step <= 0 || step >= 1.9 * em || Math.abs(to.box[start] - from.box[start]) >= 0.15 * em) return false;
            const edge = far * Math.max(...lines.filter(other => upright(other) && Math.abs(other.size - em) < 0.1 * em).map(({ box }) => far * box[end]));
            const room = far * (edge - from.box[end]);
            return room <= Math.abs(to.words[0].box[end] - to.words[0].box[start]) + (space || 0.25 * em);
        };
        const startsTogether = (line, neighbour, distance) => {
            if (!upright(neighbour) || line.rtl !== neighbour.rtl) return false;
            const start = line.rtl ? 2 : 0;
            return Math.abs(line.box[start] - neighbour.box[start]) <= Math.max(distance, 0.05 * line.size);
        };
        for (let i = 1; i < ordered.length; i += 1) {
            const a = ordered[i - 1], b = ordered[i];
            if (!upright(a) || !upright(b) || a.box[3] > b.box[1] || !centredLines([a, b])) continue;
            // The same margin or flowing wrap is stronger evidence when a line is at the edge of a centred band.
            const distance = Math.abs((a.box[0] + a.box[2]) - (b.box[0] + b.box[2])) / 2;
            if (startsTogether(a, ordered[i - 2], distance) || startsTogether(b, ordered[i + 1], distance) || wraps(ordered[i - 2], a) || wraps(b, ordered[i + 1])) continue;
            centred.add(a);
            centred.add(b);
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
            const edge = far * Math.max(...lines.filter(other => other.turned === line.turned && other.colGroup === line.colGroup && other.column === line.column && Math.abs(other.size - em) < 0.1 * em).map(({ box }) => far * box[end]));
            const disjointX = last && (line.box[0] >= last.box[2] || last.box[0] >= line.box[2]);
            const beside = sameCol && disjointX && Math.abs((last.box[1] + last.box[3]) / 2 - (line.box[1] + line.box[3]) / 2) < 0.4 * em && (line.box[0] > last.box[2] || line.rtl && line.box[2] < last.box[0]);
            const step = last && (line.box[1] + line.box[3]) / 2 - (last.box[1] + last.box[3]) / 2, room = last && far * (edge - last.box[end]);
            const same = sameCol && !centred.has(last) && Math.abs(last.size - line.size) < 0.1 * em && every(last, 'bold') === every(line, 'bold') && every(last, 'mono') === every(line, 'mono');
            // The next word would have found room: the line before was ended on purpose (unless it clearly continues mid-sentence onto a flush-left lowercase line).
            const continues = last && !/[.!?…:»”"')\]]$/u.test(last.text.trim()) && /^\p{Ll}/u.test(line.text.trim()) && Math.abs(line.box[start] - last.box[start]) < 0.15 * em;
            const ended = last && !continues && room > Math.abs(line.words[0].box[end] - line.words[0].box[start]) + (space || 0.25 * em) && !every(line, 'mono') && !group.cells;
            // A flowing paragraph keeps one margin: flush left (or a first-line indent returning to that margin), never drifting inward or across columns.
            const overlapX = last && line.box[0] < group.lines[0].box[2] && line.box[2] > group.lines[0].box[0];
            const margin = last && (group.lines.length === 1
                ? Math.abs(line.box[start] - last.box[start]) < 0.15 * em || far * (last.box[start] - line.box[start]) > em && far * (line.box[end] - last.box[end]) <= em
                : Math.abs(line.box[start] - group.lines[1].box[start]) < 0.15 * em);
            const flows = overlapX && (every(line, 'mono') || group.cells || margin || BULLET.test(group.lines[0].text));
            const bullet = BULLET.test(line.text) && !(last && !/^[•◦▪■●○‣–-]\s/u.test(line.text) && !/[.!?…:]$/u.test(last.text.trim()) && !BULLET.test(group.lines[0].text));
            if (beside && same) { group.lines.push(line); group.cells = true; }
            else if (same && line.turned && last.turned && !ended && Math.abs(line.box[0] - last.box[0]) < 2.2 * em) group.lines.push(line);
            else if (same && !line.turned && !last.turned && flows && step > 0 && step < (group.step ? 1.35 * group.step : 1.9 * em) && !ended && !bullet && !(LEADER.test(line.text) !== LEADER.test(last.text))) { group.lines.push(line); group.step ||= step; }
            else groups.push({ lines: [line] });
        }
        for (const { lines } of groups) {
            const [line] = lines, code = lines.every(line => every(line, 'mono')), large = median(lines.map(({ size }) => size)) / body, short = lines.length < 4 && lines.reduce((sum, { text }) => sum + text.length, 0) < 200;
            const title = short && !code && !line.turned && !/^[•◦▪■●○‣]/u.test(line.text) && /\p{L}/u.test(line.text) && (large > 1.15 || !bold && large > 0.9 && lines.every(line => every(line, 'bold')) && !/[.,;:]$/u.test(lines.at(-1).text));
            regions.push({ label: code ? 'algorithm' : title ? large > 1.6 ? 'doc_title' : 'paragraph_title' : lines.every(({ text }) => LEADER.test(text)) ? 'content' : 'text', box: lines.map(({ box }) => box).reduce(join), first: order.get(line), lines, ...(centred.has(line) && { align: 'center' }), ...(line.column && { column: line.column, colGroup: line.colGroup }) });
        }
        // A picture or drawn table stands where XY-cut placed it (respecting columns), or after what stands above it.
        const parts = regions.filter(({ lines }) => lines);
        for (const picture of regions.filter(({ lines }) => !lines).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))) {
            const at = parts.findIndex(part => (order.get(part.lines?.[0] ?? part) ?? 0) > (order.get(picture) ?? Infinity));
            parts.splice(at < 0 ? parts.length : at, 0, picture);
        }
        // Words set sideways at the edge of an upright page stand beside what is printed next to them.
        const lies = ({ lines }) => lines?.every(line => Math.abs(Math.abs(line.turn) - Math.PI / 2) < 0.1 && !line.stands);
        for (const part of parts.filter(lies)) { parts.splice(parts.indexOf(part), 1); const at = parts.findIndex(({ box }) => box[3] > part.box[1]); parts.splice(at < 0 ? parts.length : at, 0, { ...part, label: 'lying', turn: part.lines[0].turn }); }
        page.regions = parts;
    }
}
