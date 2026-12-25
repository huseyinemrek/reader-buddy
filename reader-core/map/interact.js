// Interaction and camera controller for the library map canvas: pan, zoom, pinch, focus ring glides, keyboard nav, and clean teardown.
import { buildEdgePaths, createRenderer } from './draw.js';
import { assignSlots, ringSlots } from './layout.js';

const MOST_ZOOM = 10, FOCUS_ZOOM = Math.log(1.3), LEAVE_ZOOM = Math.log(1.15), NARROW = 620, HUD = 58;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const ease = t => 1 - (1 - t) ** 4;
const byWeight = (a, b) => (b.kind === 'book') - (a.kind === 'book') || (b.kind === 'theme') - (a.kind === 'theme') || a.aside - b.aside || b.degree - a.degree || a.id - b.id;
const sameTie = (a, b) => Boolean(a && b && ((a.a.id === b.a.id && a.b.id === b.b.id) || (a.a.id === b.b.id && a.b.id === b.a.id)));

/** Mounts an interactive canvas inside `host`. All listeners and caches are cleared on `dispose()`. */
export function mountNetwork(host, on) {
    const view = document.createElement('canvas');
    view.className = 'wiki-net';
    view.tabIndex = 0;
    view.setAttribute('role', 'application');
    if (on.label) view.setAttribute('aria-label', on.label);
    host.append(view);

    const renderer = createRenderer(view);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let still = reduced.matches;
    const onMotion = event => { still = event.matches; };
    reduced.addEventListener?.('change', onMotion);

    let W = 0, H = 0, cam = { x: 0, y: 0, k: 1 }, fitK = 1;
    let nodes = [], byId = new Map(), edges = [], spine = [], bounds = null, scale = { sx: 1, sy: 1 }, setKey = '', paths = [], crowded = false;
    let focus = null, members = [], camBefore = null, hover = null, lit = null, dim = 0, closest = null;
    let move = null, camMove = null, raf = 0, last = 0;
    let boxes = [], phrases = [], asked = null, pointed = null;
    let push = { node: null, sum: 0, at: 0 }, motion = { at: 0, asks: false }, quietUntil = 0;

    const far = () => cam.k / fitK;
    const home = n => ({ x: n.hx * cam.k + cam.x, y: n.hy * cam.k + cam.y });
    const glide = () => move ? ease(clamp((last - move.start) / move.time, 0, 1)) : 1;
    const snap = n => ({ x: n.x, y: n.y, r: n.r, alpha: n.alpha });
    const backNow = () => { const e = glide(); return move ? move.back + ((focus ? 0.13 : 1) - move.back) * e : (focus ? 0.13 : 1); };

    function sizeOf(n) {
        const full = (n.kind === 'book' ? 10 + Math.min(4, Math.log2(n.degree + 1) * 0.5) : n.kind === 'theme' ? 7 : 3.6 + Math.min(3, Math.log2(n.degree + 1) * 0.6)) * (W < NARROW ? (focus ? 0.85 : n.kind === 'theme' ? 0.5 : 0.7) : 1);
        if (n === focus) return Math.max(15, full * 1.3);
        if (n.member || n.kind === 'book' || n.kind === 'theme') return full;
        return full * Math.min(1, Math.max(0.42, Math.min(1, Math.sqrt(110 / Math.max(1, nodes.length)))) * Math.sqrt(far()));
    }

    function place(n, e, back) {
        const own = home(n);
        if (n.glide) {
            const to = n.glide.to || own;
            n.x = n.glide.from.x + (to.x - n.glide.from.x) * e;
            n.y = n.glide.from.y + (to.y - n.glide.from.y) * e;
            n.r = n.glide.from.r + (sizeOf(n) - n.glide.from.r) * e;
            n.alpha = n.glide.from.alpha + ((n.member ? 1 : n.extra ? 0 : back) - n.glide.from.alpha) * e;
        } else { n.x = own.x; n.y = own.y; n.r = sizeOf(n); n.alpha = back; }
    }

    function hudBoxes() {
        if (typeof on.hudBoxes === 'function') return on.hudBoxes(W, H);
        return [{ x1: W - 270, x2: W, y1: H - 50, y2: H }, { x1: 0, x2: Math.min(300, W * 0.4), y1: H - 50, y2: H }, { x1: 0, x2: 200, y1: 0, y2: 52 }];
    }

    const paintNow = () => {
        const e = glide(), back = move ? move.back + ((focus ? 0.13 : 1) - move.back) * e : (focus ? 0.13 : 1);
        for (const n of nodes) place(n, e, back);
        ({ boxes, phrases } = renderer.paint({ W, H, cam, fitK, nodes, edges, paths, spine, focus, members, lit, dim, closest, crowded, asked, pointed, e, back, fresh: Boolean(move?.fresh), moving: Boolean(move), hudBoxes: hudBoxes() }));
    };

    const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
    function frame(now) {
        raf = 0;
        const step = Math.min(50, now - last || 16);
        last = now;
        if (camMove) {
            const e = ease(clamp((now - camMove.start) / camMove.time, 0, 1));
            for (const k of ['x', 'y', 'k']) cam[k] = camMove.from[k] + (camMove.to[k] - camMove.from[k]) * e;
            if (e >= 1) camMove = null;
        }
        const wanted = hover ? 1 : 0;
        dim += (wanted - dim) * (still ? 1 : 1 - Math.exp(-step / 55));
        if (Math.abs(wanted - dim) < 0.01) { dim = wanted; if (!hover) lit = null; }
        paintNow();
        if (move && now - move.start >= move.time) {
            move = null;
            for (const n of nodes) if (n.glide && !n.glide.to) n.glide = null;
            if (nodes.some(n => n.extra && !n.member)) { nodes = nodes.filter(n => !n.extra || n.member); byId = new Map(nodes.map(n => [n.id, n])); }
            paintNow();
        }
        if (move || camMove || dim !== wanted) wake();
    }

    const told = () => on.zoom?.(Math.round(far() * 100), far() <= 1.01 && !focus, far() >= 9.9);
    const whole = () => {
        if (!bounds) return { k: 1, x: W / 2, y: H / 2 };
        const top = 44, k = Math.min((W - 60) / Math.max(1, bounds.x2 - bounds.x1), (H - HUD - 60 - top) / Math.max(1, bounds.y2 - bounds.y1), 1.4);
        return { k, x: W / 2 - ((bounds.x1 + bounds.x2) / 2) * k, y: (H - HUD + 8 + top) / 2 - ((bounds.y1 + bounds.y2) / 2) * k };
    };
    const hold = c => {
        if (!bounds) return c;
        const x1 = bounds.x1 * c.k, x2 = bounds.x2 * c.k, y1 = bounds.y1 * c.k, y2 = bounds.y2 * c.k;
        return { k: c.k, x: clamp(c.x, Math.min(W * 0.5 - x2, W * 0.5 - x1), Math.max(W * 0.5 - x2, W * 0.5 - x1)), y: clamp(c.y, Math.min(H * 0.45 - y2, H * 0.45 - y1), Math.max(H * 0.45 - y2, H * 0.45 - y1)) };
    };

    function spread() {
        const xs = nodes.map(n => n.rawX), ys = nodes.map(n => n.rawY);
        const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
        const want = (W - 60) / Math.max(120, H - HUD - 60), have = Math.max(80, x2 - x1) / Math.max(80, y2 - y1);
        const sx = clamp(Math.sqrt(want / have) ** 1.6, 0.7, 1.5), sy = clamp(1 / Math.sqrt(want / have) ** 0.4, 0.8, 1.4);
        scale = { sx, sy };
        for (const n of nodes) { n.hx = n.rawX * sx; n.hy = n.rawY * sy; }
        bounds = { x1: x1 * sx - 30, x2: x2 * sx + 30, y1: y1 * sy - 22, y2: y2 * sy + 40 };
        paths = buildEdgePaths(edges);
    }

    function resize() {
        const w = host.clientWidth, h = host.clientHeight;
        if (!w || !h || (w === W && h === H)) return false;
        const ratio = Math.min(2, devicePixelRatio || 1);
        W = w; H = h; view.width = Math.round(w * ratio); view.height = Math.round(h * ratio);
        if (!nodes.length) return false;
        spread(); cam = whole(); fitK = cam.k; camBefore = null; camMove = null;
        if (focus) gather(false);
        told(); last = performance.now(); paintNow();
        return true;
    }

    const start = (time, back, fresh = false) => { last = performance.now(); move = { start: last, time: still ? 1 : time, back, fresh }; wake(); };
    function gather(moving = true) {
        const { center, slots } = ringSlots(W, H, members.length);
        const angles = members.map(n => (n.extra ? null : Math.atan2((n.hy - focus.hy) / Math.max(1, H), (n.hx - focus.hx) / Math.max(1, W))));
        const places = assignSlots(angles, slots);
        focus.glide = { from: moving ? snap(focus) : { ...center, r: sizeOf(focus), alpha: 1 }, to: center };
        members.forEach((n, i) => { const to = places[i] || center; n.glide = { from: moving ? snap(n) : { ...to, r: sizeOf(n), alpha: 1 }, to }; });
    }

    function setHover(n) {
        if (n === hover) return;
        hover = n;
        if (n) {
            const ties = edges.filter(e => e.a === n || e.b === n).map(edge => ({ edge, other: edge.a === n ? edge.b : edge.a })).sort((a, b) => byWeight(a.other, b.other));
            lit = { node: n, near: new Set(ties.map(t => t.other)), ties };
        }
        view.style.cursor = n ? 'pointer' : '';
        on.hover?.(n?.item || null);
        last = performance.now(); wake();
    }

    function nodeAt(x, y, reach = 0) {
        const pool = focus ? [focus, ...members] : nodes;
        let best = null, least = Infinity;
        for (const n of pool) {
            const d = Math.hypot(n.x - x, n.y - y), big = n.kind === 'book' || n.kind === 'theme';
            if (d <= n.r + (focus || big ? 9 : 5) + reach && d - n.r * (big ? 1.5 : 1) < least) { best = n; least = d - n.r * (big ? 1.5 : 1); }
        }
        return best || boxes.find(b => x > b.x1 && x < b.x2 && y > b.y1 && y < b.y2 && b.n.alpha > 0.5)?.n || null;
    }
    const tieAt = (x, y, reach = 0) => phrases.find(b => b.alpha > 0.4 && x > b.x1 - reach && x < b.x2 + reach && y > b.y1 - reach && y < b.y2 + reach)?.e || null;
    const dropTie = () => { if (asked) { asked = null; on.tie?.(null); } };

    function zoomBy(factor, x, y, reach = 0) {
        const time = performance.now(), amount = Math.log(factor);
        if (time - motion.at > 450) motion.asks = far() >= MOST_ZOOM * 0.99;
        motion.at = time;
        if (time < quietUntil || !nodes.length) return;
        dropTie();
        const n = nodeAt(x, y, reach);
        if (n !== push.node || time - push.at > 700 || Math.sign(amount) !== Math.sign(push.sum || amount)) push = { node: n, sum: 0 };
        push.at = time; push.sum += amount;
        if (focus) {
            if (push.sum < -LEAVE_ZOOM) { quietUntil = time + 420; on.focus?.(null); }
            else if (n && n !== focus && push.sum > FOCUS_ZOOM) { quietUntil = time + 420; on.focus?.(n.item); }
            return;
        }
        if (n && motion.asks && push.sum > FOCUS_ZOOM) { quietUntil = time + 420; camBefore = { ...cam }; on.focus?.(n.item); return; }
        camMove = null;
        const k = clamp(cam.k * factor, fitK, fitK * MOST_ZOOM), ratio = k / cam.k;
        cam = k <= fitK * 1.001 ? whole() : hold({ k, x: x - (x - cam.x) * ratio, y: y - (y - cam.y) * ratio });
        told(); wake();
    }

    const fingers = new Map();
    let grip = null, pinch = null, lastClick = null;
    const spot = event => { const r = view.getBoundingClientRect(); return { x: event.clientX - r.left, y: event.clientY - r.top }; };
    const onDown = event => {
        if (event.button) return;
        const p = spot(event);
        fingers.set(event.pointerId, p); view.setPointerCapture(event.pointerId);
        if (fingers.size === 2) { const [a, b] = fingers.values(); pinch = Math.hypot(a.x - b.x, a.y - b.y); grip = null; return; }
        const touch = event.pointerType === 'touch', tie = tieAt(p.x, p.y) || (touch && !nodeAt(p.x, p.y, 9) && tieAt(p.x, p.y, 8)) || null;
        grip = { p, n: tie ? null : nodeAt(p.x, p.y, touch ? 9 : 0), tie, cam: { ...cam }, hx: 0, hy: 0, moved: false };
        if (grip.n) { grip.hx = grip.n.hx; grip.hy = grip.n.hy; }
    };
    const onMove = event => {
        const p = spot(event);
        if (fingers.has(event.pointerId)) fingers.set(event.pointerId, p);
        if (fingers.size === 2) {
            const [a, b] = fingers.values(), d = Math.hypot(a.x - b.x, a.y - b.y);
            if (pinch && Math.abs(d - pinch) > 2) { zoomBy(d / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2, 14); pinch = d; }
            return;
        }
        if (!grip) {
            if (event.pointerType !== 'touch') {
                const tie = tieAt(p.x, p.y);
                setHover(tie ? null : nodeAt(p.x, p.y));
                if (tie !== pointed) { pointed = tie; view.style.cursor = tie || hover ? 'pointer' : ''; wake(); }
            }
            return;
        }
        const dx = p.x - grip.p.x, dy = p.y - grip.p.y;
        if (!grip.moved && Math.hypot(dx, dy) < 6) return;
        grip.moved = true;
        if (focus) return;
        dropTie();
        if (grip.n) {
            // Update both scaled and raw coordinates so a resize keeps the dragged position.
            grip.n.hx = grip.hx + dx / cam.k; grip.n.hy = grip.hy + dy / cam.k;
            grip.n.rawX = grip.n.hx / scale.sx; grip.n.rawY = grip.n.hy / scale.sy;
            paths = buildEdgePaths(edges);
        } else { camMove = null; view.style.cursor = 'grabbing'; cam = hold({ k: cam.k, x: grip.cam.x + dx, y: grip.cam.y + dy }); }
        wake();
    };
    const onUp = event => {
        fingers.delete(event.pointerId);
        if (fingers.size) { grip = null; return; }
        const g = grip; grip = null; pinch = null; view.style.cursor = hover || pointed ? 'pointer' : '';
        if (!g || g.moved || event.type === 'pointercancel') return;
        const time = performance.now();
        if (g.n && lastClick && lastClick.id === g.n.id && time - lastClick.time < 380) { const { item } = lastClick; lastClick = null; on.open?.(item); return; }
        lastClick = g.n ? { id: g.n.id, item: g.n.item, time } : null;
        if (g.tie) { asked = g.tie; on.tie?.(g.tie.a.item, g.tie.b.item, phrases.find(b => sameTie(b.e, asked)) || { x1: g.p.x, x2: g.p.x, y1: g.p.y, y2: g.p.y }); wake(); return; }
        if (g.n) { camBefore ??= { ...cam }; on.click?.(g.n.item); } else if (focus) on.focus?.(null);
    };
    const onLeave = () => { if (!grip) { setHover(null); if (pointed) { pointed = null; wake(); } } };
    const onWheel = event => {
        event.preventDefault();
        const p = spot(event), delta = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 400 : 1);
        zoomBy(Math.exp(clamp(-delta, -120, 120) * (event.ctrlKey ? 0.008 : 0.0014)), p.x, p.y);
    };
    const onKey = event => {
        const way = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[event.key];
        if (way) {
            event.preventDefault();
            const from = hover || focus || { x: W / 2, y: H / 2 }, pool = (focus ? [focus, ...members] : nodes).filter(n => n !== hover && n.x > 0 && n.x < W && n.y > 0 && n.y < H);
            const cost = n => { const dx = n.x - from.x, dy = n.y - from.y, proj = dx * way[0] + dy * way[1]; return proj <= 1 ? Infinity : proj + 2.2 * Math.abs(dx * way[1] + dy * way[0]); };
            const next = pool.reduce((a, n) => (cost(n) < (a ? cost(a) : Infinity) ? n : a), null);
            if (next) setHover(next);
        } else if ((event.key === 'Enter' || event.key === ' ') && (hover || focus)) {
            event.preventDefault();
            if (hover && hover !== focus) { camBefore ??= { ...cam }; on.click?.(hover.item); } else on.open?.(focus.item);
        }
    };
    const onBlur = () => setHover(null);

    view.addEventListener('pointerdown', onDown);
    view.addEventListener('pointermove', onMove);
    view.addEventListener('pointerup', onUp);
    view.addEventListener('pointercancel', onUp);
    view.addEventListener('pointerleave', onLeave);
    view.addEventListener('wheel', onWheel, { passive: false });
    view.addEventListener('keydown', onKey);
    view.addEventListener('focus', wake);
    view.addEventListener('blur', onBlur);

    return {
        view, resize,
        show(list, ties, { spineRows = [], first = null } = {}) {
            view.hidden = false;
            const key = list.map(n => n.item.id).join(), same = key === setKey, old = byId, had = nodes.length > 0;
            if (!same) {
                hover = lit = null; dim = 0; focus = null; members = []; camBefore = null; move = null; camMove = null; setKey = key;
                nodes = list.map(({ item, x, y, color, name, order }) => ({ item, id: item.id, kind: item.kind || 'note', title: item.title, name: name || item.title, degree: item.links.size, color, order, rawX: x, rawY: y, hx: x, hy: y, x: 0, y: 0, r: 0, alpha: 0, aside: false }));
                byId = new Map(nodes.map(n => [n.id, n]));
                crowded = nodes.length > 220;
            }
            list.forEach(({ item, aside }) => { byId.get(item.id).aside = Boolean(aside); });
            closest = first ? byId.get(first.id) : null;
            edges = ties.map(({ from, to, relation, strong, shared }) => ({ a: byId.get(from), b: byId.get(to), relation, strong, shared, sign: (from + to) % 2 ? -1 : 1 })).filter(e => e.a && e.b);
            if (!W) resize();
            if (!same) {
                spread(); cam = whole(); fitK = cam.k;
                if (had) for (const n of nodes) { const was = old.get(n.id); n.glide = { from: was ? snap(was) : { ...home(n), r: 0, alpha: 0 }, to: null }; }
                spine = spineRows.filter(r => r.length > 1).map(row => { const p = new Path2D(); row.forEach((pt, i) => (i ? p.lineTo(pt.x * scale.sx, pt.y * scale.sy) : p.moveTo(pt.x * scale.sx, pt.y * scale.sy))); return p; });
                start(had ? 520 : 1, 1, had);
            } else paths = buildEdgePaths(edges);
            told(); wake();
        },
        focus(item, around = []) {
            if (!item) {
                if (!focus) return 0;
                const back = backNow();
                for (const n of [focus, ...members]) { n.glide = { from: snap(n), to: null }; n.member = false; n.tie = null; }
                focus = null; members = []; hover = closest = null;
                if (camBefore) camMove = { from: { ...cam }, to: camBefore, start: performance.now(), time: still ? 1 : 480 };
                camBefore = null; start(480, back); on.hover?.(null); told();
                return 0;
            }
            resize();
            const back = backNow(), leaving = new Set(focus ? [focus, ...members] : []);
            let focusNode = null;
            const ensure = ({ item: own, color, name, order }) => {
                if (byId.has(own.id)) return byId.get(own.id);
                const hx = focusNode ? focusNode.hx : (bounds.x1 + bounds.x2) / 2, hy = focusNode ? focusNode.hy : (bounds.y1 + bounds.y2) / 2;
                const made = { item: own, id: own.id, kind: own.kind || 'note', title: own.title, name: name || own.title, degree: own.links.size, color, order, rawX: hx / scale.sx, rawY: hy / scale.sy, hx, hy, x: focusNode ? focusNode.x : 0, y: focusNode ? focusNode.y : 0, extra: true, aside: false, r: 2, alpha: 0 };
                nodes.push(made); byId.set(own.id, made);
                return made;
            };
            focusNode = ensure(item.item ? item : { item });
            const fit = ringSlots(W, H, around.length).slots.length;
            focus = focusNode; focus.member = true; focus.tie = null; focus.side = 0; leaving.delete(focus);
            members = around.slice(0, fit).map(entry => {
                const n = ensure(entry); n.member = true; n.side = 0;
                n.tie = { a: focus, b: n, relation: entry.relation, sign: n.id % 2 ? 1 : -1 };
                leaving.delete(n); return n;
            });
            for (const n of leaving) { n.member = false; n.tie = null; n.glide = { from: snap(n), to: null }; }
            hover = lit = null; dim = 0; gather(); start(520, back); told();
            return fit;
        },
        letGo() { asked = null; wake(); },
        zoom(factor) { zoomBy(factor, W / 2, (H - HUD) / 2); },
        fit() {
            if (focus) { camBefore = null; on.focus?.(null); }
            if (nodes.length) { camMove = { from: { ...cam }, to: whole(), start: performance.now(), time: still ? 1 : 380 }; wake(); }
        },
        hide() { view.hidden = true; setKey = ''; nodes = []; byId = new Map(); edges = []; focus = null; members = []; hover = lit = asked = pointed = closest = null; phrases = []; },
        dispose() {
            cancelAnimationFrame(raf);
            reduced.removeEventListener?.('change', onMotion);
            view.removeEventListener('pointerdown', onDown);
            view.removeEventListener('pointermove', onMove);
            view.removeEventListener('pointerup', onUp);
            view.removeEventListener('pointercancel', onUp);
            view.removeEventListener('pointerleave', onLeave);
            view.removeEventListener('wheel', onWheel);
            view.removeEventListener('keydown', onKey);
            view.removeEventListener('focus', wake);
            view.removeEventListener('blur', onBlur);
            renderer.clear();
            view.remove();
        }
    };
}
