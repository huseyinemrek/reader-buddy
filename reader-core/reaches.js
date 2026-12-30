// How far the unseen words over a printed page or a picture reach, so that a selection drawn by hand follows the pointer.
/**
 * How far each run reaches beyond its letters, [up, right, down, left]: half the way to the next line and to what stands beside it, or
 * to the edge where nothing does. So a pointer between two lines still touches one of them; where it touched nothing, a
 * selection drawn by hand leapt to the end of the page. No run reaches over the letters of another.
 * `runs`: [left, top, width, height], all in parts of the width of the page or picture they stand on; `high` is its height.
 */
export function reachesOf(runs, high) {
    const all = runs.map(([left, top, width, height]) => ({ left, top, right: left + width, bottom: top + height })), rows = [];
    for (const run of [...all].sort((a, b) => a.top - b.top)) {
        const row = rows.at(-1);
        if (row && (row.top + row.bottom) / 2 > run.top && (run.top + run.bottom) / 2 < row.bottom) { row.runs.push(run); row.bottom = Math.max(row.bottom, run.bottom); } else rows.push({ top: run.top, bottom: run.bottom, runs: [run] });
    }
    rows.forEach((row, i) => {
        const next = (run, by) => { for (let j = i + by; rows[j]; j += by) if (rows[j].runs.some(one => run.left < one.right && one.left < run.right)) return rows[j]; return null; };
        for (const run of row.runs) {
            const above = next(run, -1), below = next(run, 1);
            run.from = Math.min(run.top, above ? (row.top + above.bottom) / 2 : 0); run.to = Math.max(run.bottom, below ? (row.bottom + below.top) / 2 : high);
        }
    });
    return all.map(run => {
        let left = 2 * run.left, right = 2 * (1 - run.right);   // (halved below, like the way to a neighbour)
        for (const other of all) if (other !== run && other.top < run.to && other.bottom > run.from) {
            if (other.left + other.right > run.left + run.right) right = Math.min(right, other.left - run.right); else left = Math.min(left, run.left - other.right);
        }
        return [run.top - run.from, Math.max(0, right / 2), run.to - run.bottom, Math.max(0, left / 2)];
    });
}
