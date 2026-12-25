// Reading order and alignment measured from a PDF's printed geometry (binary max-gap XY-cut + centre axis).
import { median } from './geometry.mjs';

const byMid = (a, b) => (a.box[1] + a.box[3]) - (b.box[1] + b.box[3]);
const byLeft = (a, b) => a.box[0] - b.box[0];
const sameRow = (a, b) => (a.box[1] + a.box[3]) / 2 < b.box[3] && (b.box[1] + b.box[3]) / 2 < a.box[3];

/** Widest empty gap along `axis` (0 = X, 1 = Y), splitting `lines` into two parts at that single cut. */
function widestCut(lines, axis) {
    const sorted = [...lines].sort((a, b) => a.box[axis] - b.box[axis]);
    let gap = 0, at = -1, maxEnd = sorted[0].box[axis + 2];
    for (let i = 1; i < sorted.length; i += 1) {
        const current = sorted[i].box[axis] - maxEnd;
        if (current > gap) { gap = current; at = i; }
        maxEnd = Math.max(maxEnd, sorted[i].box[axis + 2]);
    }
    return at > 0 ? [sorted.slice(0, at), sorted.slice(at)] : null;
}

/** Disjoint strips along `axis` (used to detect multi-column grids / single-row tables). */
function stripsAlong(lines, axis) {
    const strips = [];
    for (const line of [...lines].sort((a, b) => a.box[axis] - b.box[axis])) {
        const from = line.box[axis], to = line.box[axis + 2], last = strips.at(-1);
        if (last && from <= last.to) { last.to = Math.max(last.to, to); last.lines.push(line); }
        else strips.push({ from, to, lines: [line] });
    }
    return strips;
}

/** A 1-to-1 row-aligned grid with equal row counts and no hanging indents is a borderless table, not independent columns. */
function isTableGrid(strips) {
    const count = strips[0].length;
    if (count < 2 || strips.some(strip => strip.length !== count)) return false;
    for (const strip of strips) {
        const em = median(strip.map(line => line.size || line.box[3] - line.box[1])), side = strip.some(line => line.rtl) ? 2 : 0;
        if (Math.max(...strip.map(line => line.box[side])) - Math.min(...strip.map(line => line.box[side])) > 0.5 * em) return false;
    }
    for (let r = 0; r < count; r += 1) {
        if (strips.slice(1).some(strip => !sameRow(strips[0][r], strip[r]))) return false;
    }
    return true;
}

/** Order upright lines by recursive binary max-gap XY-cut: respects multi-column gutters, borderless tables, tilted lines, and out-of-order headings. */
export function orderLines(lines) {
    const lying = lines.filter(line => line.turned), upright = lines.filter(line => !line.turned);
    if (lying.length >= upright.length) return lines;
    if (lying.length) {   // words that stand sideways on an upright page go before what is printed beside them or below
        const ordered = orderLines(upright);
        for (const line of lying) { const at = ordered.findIndex(({ box }) => box[3] > line.box[1]); ordered.splice(at < 0 ? ordered.length : at, 0, line); }
        return ordered;
    }
    const rtl = lines.every(line => line.rtl);
    let colGroup = 0;

    const visit = group => {
        if (group.length < 2) return group;
        // If full-width lines (e.g. a title above or page number below) bridge a multi-column gutter, split around them first.
        const beside = group.filter(a => group.some(b => b !== a && sameRow(a, b) && (a.box[2] <= b.box[0] || b.box[2] <= a.box[0])));
        const gutterStrips = beside.length > 1 ? stripsAlong(beside, 0) : [];
        if (gutterStrips.length > 1) {
            const gutters = gutterStrips.slice(1).map((strip, i) => (gutterStrips[i].to + strip.from) / 2);
            const spanners = group.filter(({ box }) => gutters.some(x => box[0] < x && box[2] > x));
            if (spanners.length && spanners.length < group.length) {
                const cuts = [...spanners].sort(byMid);
                const bands = [];
                let rest = group.filter(item => !spanners.includes(item));
                for (const span of cuts) {
                    const mid = (span.box[1] + span.box[3]) / 2;
                    const above = rest.filter(item => (item.box[1] + item.box[3]) / 2 < mid);
                    rest = rest.filter(item => (item.box[1] + item.box[3]) / 2 >= mid);
                    if (above.length) bands.push(above);
                    bands.push([span]);
                }
                if (rest.length) bands.push(rest);
                return bands.flatMap(visit);
            }
        }
        const yCut = widestCut(group, 1);
        const xCols = stripsAlong(group, 0).map(({ lines }) => [...lines].sort(byMid));
        // X-strips are only side-by-side columns when they actually overlap vertically (never a closing brace or short line sitting below).
        const ySpan = col => [Math.min(...col.map(l => l.box[1])), Math.max(...col.map(l => l.box[3]))];
        const sideBySide = xCols.length > 1 && xCols.every((col, i) => {
            const [a0, a1] = ySpan(col);
            return xCols.some((other, j) => { if (i === j) return false; const [b0, b1] = ySpan(other); return a0 < b1 && b0 < a1; });
        });
        const singleRow = !yCut && sideBySide && xCols.every(col => col.length === 1);
        // A gutter that separates overlapping columns stays a gutter even where one column runs out of text.
        const preferX = sideBySide && !singleRow && !isTableGrid(xCols);

        if (preferX) {
            const cols = rtl ? [...xCols].reverse() : xCols;
            const id = group[0].colGroup || ++colGroup;
            return cols.flatMap((col, i) => {
                const ordered = visit(col);
                for (const line of ordered) if (!line.column) { line.column = i + 1; line.colGroup = id; }
                return ordered;
            });
        }
        if (yCut) return yCut.flatMap(visit);
        return [...group].sort(singleRow ? (a, b) => rtl ? b.box[0] - a.box[0] : byLeft(a, b) : byMid);
    };

    return visit(lines);
}

/** Whether lines are printed around one axis: their ends differ by more than a space between words, their middles by less, and by less than half of that: where only one end moves, the middle moves by half. */
export function centredLines(lines) {
    if (lines.length < 2 || lines.some(line => line.turned)) return false;
    const spread = values => Math.max(...values) - Math.min(...values), ends = [0, 2].map(at => spread(lines.map(({ box }) => box[at])));
    const gaps = lines.flatMap(({ words }) => (words || []).slice(1).map((word, i) => Math.max(word.box[0] - words[i].box[2], words[i].box[0] - word.box[2]))).filter(gap => gap > 0);
    const space = gaps.length ? median(gaps) : Math.min(...ends);
    return Math.min(...ends) > space && spread(lines.map(({ box }) => (box[0] + box[2]) / 2)) < Math.min(space, Math.min(...ends) / 2);
}
