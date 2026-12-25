// Canvas 2D renderer for the library map network: glows, Path2D edge batches, nodes, labels, and tie pills.
// Holds bounded caches and no event listeners.

const INK = '#eeeae0', VOID = '#0a0e0d', FONT = "'Inter', system-ui, sans-serif";
const NARROW = 620, CACHE_LIMIT = 600;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const sameTie = (a, b) => Boolean(a && b && ((a.a.id === b.a.id && a.b.id === b.b.id) || (a.a.id === b.b.id && a.b.id === b.a.id)));
const hits = (box, list) => list.some(p => box.x1 < p.x2 && box.x2 > p.x1 && box.y1 < p.y2 && box.y2 > p.y1);
const byWeight = (a, b) => (b.kind === 'book') - (a.kind === 'book') || (b.kind === 'theme') - (a.kind === 'theme') || a.aside - b.aside || b.degree - a.degree || a.id - b.id;

const bendOf = (a, b, sign) => {
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, bow = Math.min(26, d * 0.1) * sign;
    return { x: (a.x + b.x) / 2 - (dy / d) * bow, y: (a.y + b.y) / 2 + (dx / d) * bow };
};
const along = (a, q, b, t) => ({ x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * q.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * q.y + t * t * b.y });

/** Builds grouped Path2D batches for quiet non-strong edges so pan/zoom transforms them with zero re-tessellation. */
export function buildEdgePaths(edges) {
    const groups = new Map();
    for (const e of edges) {
        if (e.strong) continue;
        const color = e.a.color === e.b.color ? e.a.color : '#8aa8a0';
        const key = `${color}${e.shared ? 's' : ''}`;
        if (!groups.has(key)) groups.set(key, { color, shared: e.shared, path: new Path2D() });
        const a = { x: e.a.hx, y: e.a.hy }, b = { x: e.b.hx, y: e.b.hy }, q = bendOf(a, b, e.sign);
        const { path } = groups.get(key);
        path.moveTo(a.x, a.y); path.quadraticCurveTo(q.x, q.y, b.x, b.y);
    }
    return [...groups.values()];
}

export function createRenderer(canvas) {
    const ctx = canvas.getContext('2d');
    const glows = new Map(), widths = new Map(), wrapped = new Map();

    const remember = (cache, key, value) => {
        if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
        cache.set(key, value);
        return value;
    };

    function glow(color, x, y, r, alpha) {
        if (!glows.has(color)) {
            const dot = document.createElement('canvas'), c = dot.getContext('2d');
            dot.width = dot.height = 64;
            const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
            g.addColorStop(0, color); g.addColorStop(0.35, `${color}66`); g.addColorStop(1, `${color}00`);
            c.fillStyle = g; c.fillRect(0, 0, 64, 64);
            glows.set(color, dot);
        }
        ctx.globalAlpha = alpha;
        ctx.drawImage(glows.get(color), x - r, y - r, r * 2, r * 2);
    }

    function measure(text, font) {
        const key = `${font}|${text}`;
        if (widths.has(key)) return widths.get(key);
        ctx.font = font;
        return remember(widths, key, ctx.measureText(text).width);
    }

    function wrap(text, font, room, most) {
        const key = `${font}|${room}|${most}|${text}`;
        if (wrapped.has(key)) return wrapped.get(key);
        const out = [''];
        for (const word of String(text || '').split(/\s+/u)) {
            const next = out.at(-1) ? `${out.at(-1)} ${word}` : word;
            if (!out.at(-1) || measure(next, font) <= room) out[out.length - 1] = next;
            else out.push(word);
        }
        if (out.length > most) { out.length = most; out[most - 1] += '…'; }
        for (let i = 0; i < out.length; i += 1) {
            while (out[i].length > 2 && measure(out[i], font) > room) out[i] = `${out[i].replace(/.…?$/u, '')}…`;
        }
        return remember(wrapped, key, out);
    }

    function drawEdge(e, alpha, width) {
        const { a, b } = e, q = bendOf(a, b, e.sign);
        let paint = a.color;
        if (a.color !== b.color) {
            paint = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
            paint.addColorStop(0, a.color); paint.addColorStop(1, b.color);
        }
        ctx.strokeStyle = paint;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(q.x, q.y, b.x, b.y);
        ctx.globalAlpha = alpha * 0.16; ctx.lineWidth = width * 4; ctx.stroke();
        ctx.globalAlpha = alpha; ctx.lineWidth = width; ctx.stroke();
    }

    function drawNode(n, alpha, up, state) {
        const { W, H, crowded, closest, focus } = state;
        if (alpha < 0.01 || n.x < -40 || n.y < -40 || n.x > W + 40 || n.y > H + 40) return;
        const r = n.r * (up ? 1.18 : 1), big = n.kind === 'book' || n.kind === 'theme';
        if (big || up || n.member || !crowded) glow(n.color, n.x, n.y, r * (up ? 3.2 : 2.5), alpha * (up ? 0.75 : 0.42));
        ctx.globalAlpha = alpha;
        if (n.kind === 'wiki') {
            const d = r * 1.2;
            ctx.beginPath(); ctx.moveTo(n.x, n.y - d); ctx.lineTo(n.x + d, n.y); ctx.lineTo(n.x, n.y + d); ctx.lineTo(n.x - d, n.y); ctx.closePath();
            ctx.fillStyle = up ? n.color : VOID; ctx.fill();
            ctx.strokeStyle = n.color; ctx.lineWidth = Math.min(1.5, r * 0.4); ctx.stroke();
        } else {
            const disc = (radius, color) => { ctx.beginPath(); ctx.arc(n.x, n.y, radius, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); };
            if (big || n.member) {
                disc(r + (big ? 4.6 : 3), n.color); ctx.globalAlpha = alpha * 0.62; disc(r + (big ? 4.6 : 3), VOID);
                ctx.globalAlpha = alpha; disc(r + (big ? 3.4 : 2), VOID);
            }
            disc(r, n.color);
            if (n.order != null) {
                ctx.fillStyle = '#0d1413'; ctx.font = `800 ${Math.round(r)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                ctx.fillText(String(n.order), n.x, n.y + 0.5);
            }
        }
        if (n === closest || (n === focus && canvas.matches(':focus-visible'))) {
            ctx.beginPath(); ctx.arc(n.x, n.y, r + 7, 0, Math.PI * 2); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
        }
    }

    function drawName(n, taken, boxes, opts, state) {
        const { W, H, focus } = state, { strong, must, alpha, full } = opts;
        const big = n.kind === 'book' || n.kind === 'theme' || n === focus, narrow = W < NARROW;
        const size = (n === focus ? 14 : big ? 12.5 : 11.5) - (narrow ? 1 : 0);
        const font = `${strong || big ? 600 : 500} ${size}px ${FONT}`, high = size * 1.28;
        const rows = wrap(full ? n.title : n.name, font, full ? 210 : narrow ? 104 : big ? 150 : 128, full ? 3 : 2);
        const widest = Math.max(...rows.map(row => measure(row, font)));
        const w = widest / 2 + 4, h = rows.length * high + 3, gap = n.r + (big ? 7 : 5);
        const sides = [[0, gap], [0, -gap - h], [gap + w, -h / 2], [-gap - w, -h / 2]]
            .map(([dx, dy], side) => ({ side, x1: n.x + dx - w, x2: n.x + dx + w, y1: n.y + dy, y2: n.y + dy + h }));
        if (n.side != null && !focus) sides.sort((p, q) => (q.side === n.side) - (p.side === n.side));
        const inside = box => box.x1 > 2 && box.x2 < W - 2 && box.y1 > 2 && box.y2 < H - 2;
        const box = sides.find(b => inside(b) && !hits(b, taken)) || (must && (sides.find(inside) || sides[0]));
        if (!box) return false;
        n.side = box.side;
        taken.push(box); boxes.push({ ...box, n });
        const x = (box.x1 + box.x2) / 2;
        ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.lineJoin = 'round';
        ctx.strokeStyle = VOID; ctx.lineWidth = 4; ctx.fillStyle = strong ? '#fff' : INK;
        rows.forEach((row, i) => {
            ctx.globalAlpha = alpha * 0.92; ctx.strokeText(row, x, box.y1 + 2 + i * high);
            ctx.globalAlpha = alpha; ctx.fillText(row, x, box.y1 + 2 + i * high);
        });
        return true;
    }

    function drawPhrase(e, taken, phrases, alpha, must, state) {
        if (!e?.relation || alpha < 0.02) return;
        const { W, H, asked, pointed } = state;
        const font = `500 10.5px ${FONT}`, text = wrap(e.relation, font, 190, 1)[0], w = measure(text, font) / 2 + 8;
        const q = bendOf(e.a, e.b, e.sign);
        const at = t => { const p = along(e.a, q, e.b, t); return { x1: p.x - w, x2: p.x + w, y1: p.y - 9.5, y2: p.y + 9.5 }; };
        const box = [0.5, 0.57, 0.43, 0.64, 0.36, 0.71, 0.78, 0.29, 0.84].map(at).find(b => !hits(b, taken) && b.x1 > 0 && b.x2 < W && b.y1 > 0 && b.y2 < H - 6) || (must && at(0.5));
        if (!box) return;
        taken.push(box); phrases.push({ ...box, e, alpha });
        const up = sameTie(e, asked) || sameTie(e, pointed);
        ctx.beginPath(); ctx.roundRect(box.x1, box.y1, w * 2, 19, 9.5);
        ctx.globalAlpha = alpha * 0.95; ctx.fillStyle = up ? '#23423a' : '#121d1a'; ctx.fill();
        ctx.globalAlpha = alpha * (up ? 1 : 0.6); ctx.strokeStyle = up ? '#fff' : e.b.color; ctx.lineWidth = 1; ctx.stroke();
        ctx.globalAlpha = alpha; ctx.fillStyle = '#e6efec'; ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(text, (box.x1 + box.x2) / 2, (box.y1 + box.y2) / 2 + 0.5);
    }

    /** Paints one frame and returns the hit-test boxes for labels and tie phrase pills. */
    function paint(state) {
        const { W, H, cam, fitK, nodes, edges, paths, spine, focus, members, lit, dim, closest, e, back, fresh, hudBoxes } = state;
        const boxes = [], phrases = [];
        if (!W || !nodes.length) return { boxes, phrases };
        const ratio = canvas.width / W, far = cam.k / fitK;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const calm = (1 - 0.78 * dim * (focus ? 0 : 1)) * back ** 2 * (fresh ? e ** 3 : 1);
        const thin = clamp(4.6 / Math.sqrt(edges.length || 1), 0.1, 0.42);
        ctx.setTransform(ratio * cam.k, 0, 0, ratio * cam.k, ratio * cam.x, ratio * cam.y);
        ctx.lineWidth = 1 / cam.k;
        for (const { color, shared, path } of paths) {
            ctx.strokeStyle = color;
            ctx.globalAlpha = clamp(thin * Math.sqrt(far), 0, 0.42) * calm * (shared ? 0.75 : 1);
            ctx.stroke(path);
        }
        if (spine.length) {
            ctx.strokeStyle = '#8ac1b3'; ctx.globalAlpha = 0.3 * calm; ctx.setLineDash([5 / cam.k, 7 / cam.k]);
            for (const path of spine) ctx.stroke(path);
            ctx.setLineDash([]);
        }
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

        const near = lit?.near, isLit = n => n === lit?.node || near?.has(n);
        const bright = edges.filter(edge => edge.strong);
        for (const edge of bright) if (!focus || state.moving) drawEdge(edge, 0.78 * calm * (lit && !focus ? 1 - 0.85 * dim : 1), 1.5);
        if (lit && !focus) for (const { edge } of lit.ties) drawEdge(edge, 0.85 * dim, 1.7);
        for (const m of members) if (m.tie) drawEdge(m.tie, 0.8 * m.alpha * (lit && lit.node !== focus && lit.node !== m ? 1 - 0.6 * dim : 1), lit?.node === m ? 2.2 : 1.5);

        const order = n => n === focus || n === lit?.node ? 3 : n.member || isLit(n) ? 2 : n.kind === 'book' || n.kind === 'theme' ? 1 : 0;
        const sorted = nodes.map(n => [order(n), n]).sort((a, b) => a[0] - b[0]);
        for (const [, n] of sorted) {
            const shown = !lit || isLit(n) || n === focus ? 1 : focus ? (n.member ? 1 - 0.45 * dim : 1) : (1 - 0.8 * dim);
            drawNode(n, n.alpha * shown * (n.aside ? 0.5 : 1) * (focus && !n.member && order(n) ? 0.55 : 1), n === lit?.node && dim > 0.3, state);
        }

        const seen = n => n.x > -20 && n.y > -20 && n.x < W + 20 && n.y < H + 20;
        const taken = [...hudBoxes];
        for (const n of nodes) if (n.alpha > 0.5 && seen(n) && (n.member || n.kind === 'book' || n.kind === 'theme')) taken.push({ x1: n.x - n.r - 1, x2: n.x + n.r + 1, y1: n.y - n.r - 1, y2: n.y + n.r + 1 });

        if (focus) {
            const late = clamp((e - 0.35) / 0.65, 0, 1);
            const name = n => drawName(n, taken, boxes, { strong: n === lit?.node || n === focus, must: true, full: n === focus || n === lit?.node, alpha: n.alpha * (!lit || n === lit.node || n === focus || lit.node === focus ? 1 : 1 - 0.45 * dim) * late }, state);
            const phrase = m => drawPhrase(m.tie, taken, phrases, late * (lit && lit.node !== focus && lit.node !== m ? 1 - 0.7 * dim : 1), lit?.node === m, state);
            const own = members.filter(m => m === lit?.node), books = members.filter(m => m.kind === 'book' && m !== lit?.node), rest = members.filter(m => m.kind !== 'book' && m !== lit?.node);
            [focus, ...own, ...books].forEach(name); [...own, ...books].forEach(phrase);
            rest.forEach(name); rest.forEach(phrase);
            return { boxes, phrases };
        }
        const calmNames = (fresh ? e ** 3 : 1) * back;
        if (lit) {
            drawName(lit.node, taken, boxes, { strong: true, must: true, full: true, alpha: Math.max(dim, 0.01) }, state);
            for (const n of [...near].filter(seen).sort(byWeight).slice(0, 40)) drawName(n, taken, boxes, { alpha: dim }, state);
            for (const { edge } of lit.ties.slice(0, 40)) drawPhrase(edge, taken, phrases, dim, false, state);
        }
        if (dim < 1) {
            const rest = lit ? 1 - dim : 1;
            const inView = nodes.filter(n => seen(n) && (n.kind === 'book' || n.kind === 'theme' || n === closest));
            if (closest) drawName(closest, taken, boxes, { strong: true, must: true, full: true, alpha: rest * calmNames }, state);
            for (const n of inView) if (n.kind === 'book' && n !== closest) drawName(n, taken, boxes, { alpha: rest * calmNames }, state);
            for (const edge of bright) drawPhrase(edge, taken, phrases, rest * calmNames, false, state);
            for (const n of inView) if (n.kind === 'theme' && n !== closest) drawName(n, taken, boxes, { alpha: 0.85 * rest * calmNames }, state);
            if (edges.length <= 40) for (const edge of edges) if (!edge.strong) drawPhrase(edge, taken, phrases, 0.9 * rest * calmNames, false, state);
            const small = nodes.filter(n => n.kind !== 'book' && n.kind !== 'theme' && n !== closest && seen(n));
            if (small.length <= 170) for (const n of small.sort(byWeight)) drawName(n, taken, boxes, { alpha: (n.aside ? 0.5 : 0.82) * rest * calmNames }, state);
        }
        return { boxes, phrases };
    }

    return { paint, clear() { glows.clear(); widths.clear(); wrapped.clear(); } };
}
