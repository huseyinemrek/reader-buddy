// Pure layout algorithms for the library map: ring slots, edition alignment, constellation (grid-accelerated), and reading flow.
// Contains zero DOM or canvas references so it can run and be benchmarked cleanly in Node tests too.

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const NARROW = 620, HUD = 58;

function seeded(seed) {
    let state = (seed >>> 0) || 1;
    return () => {
        state += 0x6D2B79F5;
        let r = Math.imul(state ^ (state >>> 15), 1 | state);
        r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
}

/** Shared smooth S-curve SVG path helper for edition comparison and metro tracks. */
export const ribbonPath = (a, b) => {
    if (Math.abs(a.y - b.y) < 1) return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    const mx = ((a.x + b.x) / 2).toFixed(1);
    return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} C${mx} ${a.y.toFixed(1)}, ${mx} ${b.y.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
};

export function overviewNodes(entries) {
    const byId = new Map(entries.map(e => [e.id, e]));
    const main = entries.filter(e => {
        if (e.ownerBookIds?.size === 1 && [...e.links].every(([id, type]) => e.ownerBookIds.has(id) || type === 'edition')) return false;
        if (e.links.size !== 1) return e.links.size > 1;
        const peer = byId.get(e.links.keys().next().value);
        return peer?.links.size === 1 && (e.kind !== peer.kind ? e.kind === 'book' : e.id < peer.id);
    });
    return main.length ? main : entries;
}

export function isCrossBookBridge(entry) {
    if (!entry || entry.kind === 'book') return false;
    if (entry.kind === 'theme') return true;
    if ((entry.relatedBookIds?.size || 0) > 1) return true;
    if (entry.ownerBookIds?.size) return [...entry.links].some(([id, type]) => type !== 'local' && !entry.ownerBookIds.has(id));
    return [...entry.links.values()].some(type => type !== 'local') && entry.links.size > 1;
}

export function expandedNeighborhood(expanded, entries, { includeLocalNotes = true } = {}) {
    if (!expanded) return [];
    const seen = new Set([expanded.id]), neighbors = [];
    const push = e => { if (e && !seen.has(e.id)) { seen.add(e.id); neighbors.push(e); } };
    if (expanded.kind !== 'book') {
        for (const bi of expanded.relatedBookIds || []) push(entries[bi]);
        for (const e of entries) if (expanded.links.has(e.id)) push(e);
        neighbors.sort((a, b) => {
            const rank = e => e.kind === 'book' ? (expanded.ownerBookIds?.has(e.bookIndex) ? 0 : 1) : 2;
            return rank(a) - rank(b) || b.links.size - a.links.size || a.id - b.id;
        });
    } else {
        const direct = [], bridges = [], locals = [];
        for (const e of entries) {
            if (!expanded.links.has(e.id)) continue;
            if (e.kind === 'book') direct.push(e);
            else if (isCrossBookBridge(e)) bridges.push(e);
            else locals.push(e);
        }
        direct.forEach(push); bridges.forEach(push);
        if (includeLocalNotes || (!direct.length && !bridges.length)) locals.forEach(push);
        neighbors.sort((a, b) => {
            const rank = e => e.kind === 'book' ? 0 : (isCrossBookBridge(e) ? 1 : 2);
            return rank(a) - rank(b) || b.links.size - a.links.size || a.id - b.id;
        });
    }
    return [expanded, ...neighbors];
}

/** Concentric elliptical ring positions for focusing a node and its neighbors without label overlap. */
export function ringSlots(width, height, count) {
    const cx = width / 2, narrow = width < NARROW, top = narrow ? 82 : 34, bottom = height - HUD - 46, cy = (top + bottom) / 2;
    const rx = Math.max(60, width / 2 - (narrow ? 56 : 84)), ry = Math.max(60, (bottom - top) / 2);
    const ring = scale => {
        const steps = 360, at = [0];
        for (let i = 1; i <= steps; i += 1) {
            const a = (i - 1) / steps * Math.PI * 2 - Math.PI / 2, b = i / steps * Math.PI * 2 - Math.PI / 2;
            at.push(at[i - 1] + Math.hypot((Math.cos(b) - Math.cos(a)) * rx * scale / (narrow ? 112 : 148), (Math.sin(b) - Math.sin(a)) * ry * scale / 78));
        }
        return { scale, at, room: Math.floor(at[steps]) };
    };
    const outer = ring(1), inner = ring(0.54), hasInner = rx * 0.54 >= 165 && ry * 0.54 >= 84;
    const fit = Math.min(count, outer.room + (hasInner ? inner.room : 0));
    const inside = !hasInner || fit <= Math.min(9, outer.room) ? 0 : clamp(Math.round(fit * inner.room / (inner.room + outer.room)), fit - outer.room, inner.room);
    const place = ({ scale, at }, n, shift) => Array.from({ length: n }, (_, i) => {
        const want = ((i + shift) / n % 1) * at.at(-1);
        const angle = at.findIndex(d => d >= want) / (at.length - 1) * Math.PI * 2 - Math.PI / 2;
        return { x: cx + Math.cos(angle) * rx * scale, y: cy + Math.sin(angle) * ry * scale, angle: Math.atan2(Math.sin(angle), Math.cos(angle)) };
    });
    return { center: { x: cx, y: cy }, slots: [...place(outer, fit - inside, fit - inside === 2 ? 0.25 : 0), ...place(inner, inside, 0.5)] };
}

/** Rotates neighbor slot assignments to match each node's incoming angle and minimize crossing lines. */
export function assignSlots(angles, slots) {
    const known = angles.map((angle, i) => ({ i, angle })).sort((a, b) => (a.angle ?? 9) - (b.angle ?? 9) || a.i - b.i);
    const places = [...slots].sort((a, b) => a.angle - b.angle), n = places.length;
    if (!n) return [];
    let best = 0, least = Infinity;
    for (let shift = 0; shift < n; shift += 1) {
        let sum = 0;
        known.forEach(({ angle }, k) => { if (angle != null) sum += 1 - Math.cos(angle - places[(k + shift) % n].angle); });
        if (sum < least - 1e-9) { least = sum; best = shift; }
    }
    const out = [];
    known.forEach(({ i }, k) => { out[i] = places[(k + best) % n]; });
    return out;
}

/** Two-edition parallel side-by-side comparison layout. */
export function editionLayout(nodes, width) {
    const books = nodes.filter(n => n.kind === 'book');
    if (books.length !== 2 || !books[0].editions?.has(books[1].id) || nodes.length === 2) return null;
    const items = new Map(nodes.filter(n => n.kind !== 'book').map(n => [n.id, n]));
    const colOf = item => books.findIndex(b => item.ownerBookIds?.has(b.id));
    if ([...items.values()].some(it => colOf(it) < 0 || it.ownerBookIds.size !== 1)) return null;
    const positions = new Map(), rowHeight = width < 510 ? 96 : 68, colW = width * (width < 510 ? 0.42 : 0.40);
    const put = (item, side, row) => positions.set(item.id, { x: side ? width - colW : colW, y: (row + 0.5) * rowHeight, cell: colW + 18, side: side ? 'right' : 'left' });
    books.forEach((b, i) => put(b, i, 0));
    let row = 1, matches = 0;
    const singles = [[], []];
    for (const start of items.values()) {
        if (!items.has(start.id)) continue;
        const group = [[], []], queue = [start];
        items.delete(start.id);
        for (const item of queue) {
            group[colOf(item)].push(item);
            for (const [id, type] of item.links) {
                if (type !== 'edition') continue;
                if (colOf(item) === 0) matches += 1;
                if (!items.has(id)) continue;
                queue.push(items.get(id)); items.delete(id);
            }
        }
        if (queue.length === 1) { singles[colOf(start)].push(start); continue; }
        const rows = Math.max(group[0].length, group[1].length);
        group.forEach((side, i) => side.forEach((item, j) => put(item, i, row + j + (rows - side.length) / 2)));
        row += rows;
    }
    singles.forEach((side, i) => side.forEach((item, j) => put(item, i, row + j)));
    return { positions, height: (row + Math.max(singles[0].length, singles[1].length)) * rowHeight, matches };
}

/**
 * Deterministic cluster-aware force layout. Uses a spatial hash grid for n > 140
 * so hundreds of books settle smoothly within the 50 ms frame budget.
 */
export function constellationLayout(nodes, width = 960, height = 560, atlas = true, seedOffset = 0) {
    const n = nodes.length, positions = new Map(), cx = width / 2, cy = height / 2;
    if (!n) return { positions, width, height };
    if (n === 1) { positions.set(nodes[0].id, { x: cx, y: cy }); return { positions, width, height }; }
    if (n === 2) { const s = Math.min(width * 0.24, 180); positions.set(nodes[0].id, { x: cx - s, y: cy - 10 }); positions.set(nodes[1].id, { x: cx + s, y: cy + 10 }); return { positions, width, height }; }

    const rand = seeded(2654435761 + n * 97 + seedOffset * 7919);
    const cats = [...new Set(nodes.map(it => it.category))];
    const cols = Math.max(1, Math.ceil(Math.sqrt(cats.length * 1.6))), rows = Math.max(1, Math.ceil(cats.length / cols));
    const spanW = Math.max(width * 0.74, cols * 280), spanH = Math.max(height * 0.64, rows * 210);
    const catCenters = new Map(cats.map((c, idx) => {
        if (cats.length === 1) return [c, { x: cx, y: cy }];
        const fx = cols > 1 ? (idx % cols) / (cols - 1) - 0.5 : 0;
        const fy = rows > 1 ? Math.floor(idx / cols) / (rows - 1) - 0.5 : 0;
        return [c, { x: cx + fx * spanW + (rand() - 0.5) * 90, y: cy + fy * spanH + (rand() - 0.5) * 70 }];
    }));

    const nodeIdx = new Map(nodes.map((it, i) => [it.id, i]));
    const books = nodes.filter(it => it.kind === 'book'), bookOrder = new Map(books.map((b, i) => [b.id, i]));
    const sim = nodes.map(item => {
        const cat = catCenters.get(item.category) || { x: cx, y: cy };
        const isBook = atlas && (item.kind === 'book' || item.kind === 'theme');
        const radius = isBook ? Math.min(72, 46 + Math.sqrt(item.links.size) * 3) : Math.min(44, 28 + Math.sqrt(item.links.size) * 2.2);
        let x, y;
        if (isBook && books.length > 1) {
            const bi = bookOrder.get(item.id) || 0, frac = bi / (books.length - 1) - 0.5;
            x = cat.x * 0.45 + (cx + frac * Math.max(width * 0.72, books.length * 110)) * 0.55 + (rand() - 0.5) * 70;
            y = cat.y * 0.45 + (cy + (bi % 2 ? 1 : -1) * (55 + rand() * 85)) * 0.55 + (rand() - 0.5) * 70;
        } else {
            x = cat.x + (rand() - 0.5) * Math.min(width * 0.65, 360);
            y = cat.y + (rand() - 0.5) * Math.min(height * 0.55, 240);
        }
        return { item, id: item.id, isBook, radius, x, y, vx: 0, vy: 0, cat };
    });

    const edges = [], seen = new Set();
    for (let i = 0; i < n; i += 1) {
        const a = sim[i];
        for (const [tid, type] of a.item.links) {
            const j = nodeIdx.get(tid);
            if (j == null || j === i) continue;
            const key = i < j ? `${i}:${j}` : `${j}:${i}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const b = sim[j], bothBooks = a.isBook && b.isBook;
            edges.push({ i, j, rest: bothBooks ? (n > 30 ? 255 : 225) : (a.isBook || b.isBook ? (n > 30 ? 150 : 134) : (type === 'shared' ? 160 : 122)), strength: bothBooks ? 0.018 : (type === 'shared' ? 0.016 : 0.032) });
        }
    }

    for (const s of sim) {
        if (s.isBook) continue;
        let sx = 0, sy = 0, c = 0;
        for (const tid of s.item.links.keys()) { const j = nodeIdx.get(tid); if (j != null && sim[j].isBook) { sx += sim[j].x; sy += sim[j].y; c += 1; } }
        if (c > 0) { const ang = rand() * Math.PI * 2, jitter = c === 1 ? 102 : 48; s.x = sx / c + Math.cos(ang) * jitter * 1.15; s.y = sy / c + Math.sin(ang) * jitter * 0.85; }
    }

    const useGrid = n > 140;
    const ticks = n <= 90 ? 180 : n <= 160 ? 110 : n <= 350 ? 50 : 28;
    const repulsion = n > 50 ? 11500 : n > 25 ? 14500 : 17500;
    const cellSize = 220, invCell = 1 / cellSize, cellBias = 32768, cellStride = 65536;
    const grid = useGrid ? new Map() : null;

    const pushPair = (a, b) => {
        let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = (rand() - 0.5) * 2; dy = (rand() - 0.5) * 2; d2 = dx * dx + dy * dy; }
        const d = Math.sqrt(d2), w = (a.isBook ? 1.55 : 1) * (b.isBook ? 1.55 : 1);
        let force = (repulsion * w) / (d2 + 320);
        const minGap = a.radius + b.radius + (a.isBook && b.isBook ? 64 : 34);
        if (d < minGap) force += (minGap - d) * 0.25;
        const fx = (dx / d) * force, fy = (dy / d) * force;
        a.vx -= fx; a.vy -= fy; b.vx += fx; b.vy += fy;
    };

    for (let tick = 0; tick < ticks; tick += 1) {
        const cool = 1 - (tick / ticks) * 0.78;
        if (useGrid) {
            // Reuse one Map with integer keys so large layouts stay well under the 50 ms frame budget.
            for (const bucket of grid.values()) bucket.length = 0;
            for (let i = 0; i < n; i += 1) {
                const gx = Math.floor(sim[i].x * invCell) + cellBias;
                const gy = Math.floor(sim[i].y * invCell) + cellBias;
                const key = gx * cellStride + gy;
                let bucket = grid.get(key);
                if (!bucket) grid.set(key, bucket = []);
                bucket.push(i);
            }
            for (let i = 0; i < n; i += 1) {
                const a = sim[i];
                const gx = Math.floor(a.x * invCell) + cellBias;
                const gy = Math.floor(a.y * invCell) + cellBias;
                for (let ox = -1; ox <= 1; ox += 1) {
                    const row = (gx + ox) * cellStride + gy;
                    for (let oy = -1; oy <= 1; oy += 1) {
                        const bucket = grid.get(row + oy);
                        if (!bucket) continue;
                        for (let bi = 0; bi < bucket.length; bi += 1) {
                            const j = bucket[bi];
                            if (j > i) pushPair(a, sim[j]);
                        }
                    }
                }
            }
        } else {
            for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) pushPair(sim[i], sim[j]);
        }
        for (const e of edges) {
            const a = sim[e.i], b = sim[e.j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
            const f = (d - e.rest) * e.strength, fx = (dx / d) * f, fy = (dy / d) * f;
            const wA = a.isBook ? 0.62 : 1, wB = b.isBook ? 0.62 : 1;
            a.vx += fx * wA; a.vy += fy * wA; b.vx -= fx * wB; b.vy -= fy * wB;
        }
        for (const s of sim) {
            s.vx += (cx - s.x) * 0.012 + (cats.length > 1 ? (s.cat.x - s.x) * 0.013 : 0);
            s.vy += (cy - s.y) * 0.012 + (cats.length > 1 ? (s.cat.y - s.y) * 0.013 : 0);
            s.vx *= 0.8 * cool; s.vy *= 0.8 * cool;
            s.x += clamp(s.vx, -28, 28); s.y += clamp(s.vy, -28, 28);
        }
    }

    for (const s of sim) positions.set(s.id, { x: s.x, y: s.y });
    return { positions, width, height, spineRows: [] };
}

/** Chronological reading-order flow layout (max 4 columns per row, subtle wave, spine rows). */
export function flowLayout(nodes, width = 960, height = 560) {
    const books = nodes.filter(it => it.kind === 'book');
    const themes = nodes.filter(it => it.kind === 'theme');
    const concepts = nodes.filter(it => it.kind !== 'book' && it.kind !== 'theme');
    const ordered = books.filter(b => Number.isFinite(b.order)).sort((a, b) => String(a.seriesName || '').localeCompare(String(b.seriesName || '')) || a.order - b.order);
    const flowBooks = [...ordered, ...books.filter(b => !Number.isFinite(b.order))];
    const total = flowBooks.length;
    if (!total) return constellationLayout(nodes, width, height, true, 0);

    const cols = total <= 4 ? total : total <= 8 ? Math.ceil(total / 2) : total <= 12 ? Math.ceil(total / 3) : 4;
    const rows = Math.max(1, Math.ceil(total / cols));
    const colGap = Math.max(250, Math.min(310, (Math.max(width, 960) - 310) / Math.max(1, cols - 1)));
    const rowGap = concepts.length ? (rows === 2 ? 365 : 310) : 220;
    const worldW = Math.max(width, (cols - 1) * colGap + 310);
    const worldH = Math.max(height, (rows - 1) * rowGap + 230 + (concepts.length ? 90 : 0));
    const startY = (worldH - (rows - 1) * rowGap) / 2 - (concepts.length && rows === 1 ? 45 : 0);

    const bookHome = new Map(), bookSlot = new Map(), spineRows = [];
    flowBooks.forEach((b, idx) => {
        const row = Math.floor(idx / cols), col = idx % cols;
        const rowCount = Math.min(cols, total - row * cols);
        const x = (worldW - (rowCount - 1) * colGap) / 2 + col * colGap;
        const y = startY + row * rowGap + (cols >= 3 ? Math.sin((col / Math.max(1, rowCount - 1)) * Math.PI) * (row % 2 === 0 ? -18 : 18) : 0);
        bookHome.set(b.id, { x, y, row, col });
        bookSlot.set(b.bookIndex ?? b.id, { x, y, row, col });
        if (Number.isFinite(b.order)) (spineRows[row] ||= []).push({ x, y });
    });

    const rand = seeded(4099 + nodes.length * 19), positions = new Map();
    const sim = flowBooks.map(b => { const h = bookHome.get(b.id); return { item: b, isBook: true, x: h.x, y: h.y, hx: h.x, hy: h.y, vx: 0, vy: 0 }; });
    themes.forEach((th, idx) => {
        const linked = [...(th.relatedBookIds || [])].map(bi => bookSlot.get(bi)).filter(Boolean);
        const x = linked.length ? linked.reduce((s, p) => s + p.x, 0) / linked.length : worldW * ((idx + 0.5) / Math.max(1, themes.length));
        const y = rows > 1 ? startY + (rows - 1) * rowGap * 0.5 + ((idx % 2) * 34 - 17) : startY - 90;
        sim.push({ item: th, isBook: false, x, y, hx: x, hy: y, vx: 0, vy: 0 });
    });
    concepts.forEach((c, idx) => {
        const linked = [...(c.relatedBookIds || [])].map(bi => bookSlot.get(bi)).filter(Boolean);
        const x = linked.length ? linked.reduce((s, p) => s + p.x, 0) / linked.length + (rand() - 0.5) * 46 : worldW / 2 + (rand() - 0.5) * 220;
        const y = linked.length ? linked.reduce((s, p) => s + p.y, 0) / linked.length + (linked.every(p => p.row === linked[0].row) ? ((idx % 2 ? 1 : -1) * (88 + (idx % 3) * 24)) : (rand() - 0.5) * 52) : worldH / 2 + (rand() - 0.5) * 140;
        sim.push({ item: c, isBook: false, x, y, hx: x, hy: y, vx: 0, vy: 0 });
    });

    const ticks = sim.length > 220 ? 32 : 80;
    for (let tick = 0; tick < ticks; tick += 1) {
        const cool = 1 - (tick / ticks) * 0.72;
        for (const s of sim) {
            if (s.isBook) continue;
            s.vx = (s.vx + (s.hx - s.x) * 0.04 * cool) * 0.78;
            s.vy = (s.vy + (s.hy - s.y) * 0.04 * cool) * 0.78;
            s.x += clamp(s.vx, -20, 20); s.y += clamp(s.vy, -20, 20);
        }
    }
    for (const s of sim) positions.set(s.item.id, { x: s.x, y: s.y });
    return { positions, width: worldW, height: worldH, spineRows: spineRows.filter(Boolean) };
}
