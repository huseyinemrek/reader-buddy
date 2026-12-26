// Continuous DOM and SPA watcher for dynamic pages: live-updating boxes, streaming feeds/chats, infinite scroll, and route changes.
import { findArticle } from './article.js';

const SKIP_TAGS = 'script,style,noscript,template,svg,iframe,button,select,textarea,input,nav,dialog,menu,time,' +
    '[hidden],[aria-hidden="true"],[role="navigation"],[role="menu"],[role="menubar"],[role="progressbar"],[role="slider"],[role="timer"]';
const LEAF_BLOCKS = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,figcaption,dd,dt,td,th';
const STRUCTURAL = 'address,article,aside,blockquote,details,dialog,dd,div,dl,dt,fieldset,figcaption,figure,footer,form,' +
    'h1,h2,h3,h4,h5,h6,header,hgroup,hr,li,main,nav,ol,p,pre,section,table,ul,[role="listitem"],[role="article"],[role="log"],[aria-live]';
const FEED_ROLES = '[role="log"],[role="list"],[role="feed"],[aria-live]';
const LIVE_ATTRS = ['hidden', 'aria-hidden', 'style', 'class'];

export const normText = text => String(text || '').replace(/\s+/gu, ' ').trim();
const hasLetters = text => /\p{L}/u.test(text);

export function suffixChar(raw, oldRaw) {
    const head = String(oldRaw || '').trimEnd();
    if (!head || !raw.startsWith(head)) return 0;
    const lead = /^\s*/u.exec(raw.slice(head.length))[0].length;
    return head.length + lead < raw.length ? head.length + lead : 0;
}

function isHidden(element, host) {
    if (!element || element.nodeType !== 1) return true;
    if (host && (element === host || host.contains(element))) return true;
    if (element.matches?.(SKIP_TAGS)) return true;
    const view = element.ownerDocument?.defaultView || globalThis;
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
    if (style.display !== 'contents' && element.checkVisibility?.({ visibilityProperty: true, checkVisibilityCSS: true }) === false) return true;
    if (style.position === 'absolute' && /hidden|clip/u.test(style.overflow)) {
        const rect = element.getBoundingClientRect();
        if (rect.width <= 1 && rect.height <= 1) return true;
    }
    return false;
}

function isSkippedAncestor(element, stopAt, host) {
    const docEl = element?.ownerDocument?.documentElement;
    for (let node = element; node && node !== stopAt && node !== docEl; node = node.parentElement) {
        if (isHidden(node, host)) return true;
    }
    return false;
}

const isStructural = el => el.nodeType === 1 && (el.matches?.(STRUCTURAL) || el.tagName.includes('-'));

/** Extracts visible atomic readable blocks from any container (articles, chat feeds, custom elements, live widgets). */
export function extractReadableBlocks(root, { host = null } = {}) {
    if (!root || isHidden(root, host)) return [];
    const blocks = [];
    const visit = node => {
        if (isHidden(node, host)) return;
        const text = normText(node.textContent);
        if (!hasLetters(text)) return;
        const children = [...node.children].filter(child => !isHidden(child, host));
        const structuralChildren = children.filter(child => isStructural(child) && hasLetters(normText(child.textContent)));
        const directText = [...node.childNodes].some(child => child.nodeType === 3 && hasLetters(child.data));
        const atomic = node !== root && (
            node.matches?.(LEAF_BLOCKS) && !structuralChildren.length ||
            !structuralChildren.length ||
            (directText && !structuralChildren.some(child => child.matches?.(LEAF_BLOCKS)))
        );
        if (atomic) {
            blocks.push(node);
            return;
        }
        if (structuralChildren.length) {
            for (const child of children) {
                if (isStructural(child)) visit(child);
                else if (hasLetters(normText(child.textContent))) blocks.push(child);
            }
            return;
        }
        if (node === root) blocks.push(node);
    };
    visit(root);
    return blocks;
}

/** Finds the enclosing readable block for a mutated node (e.g. a Text node inside a chat message or live status box). */
function atomicBlockFor(node, stopAt, host) {
    let el = node?.nodeType === 3 ? node.parentElement : node;
    const doc = el?.ownerDocument || document;
    if (!el || el.nodeType !== 1 || !el.isConnected) return null;
    if (isSkippedAncestor(el, stopAt, host)) return null;
    while (el && el !== stopAt && el !== doc.body && !isStructural(el)) el = el.parentElement;
    if (!el || el === doc.body || el === doc.documentElement || isHidden(el, host)) return null;
    // If this element contains distinct readable blocks (like a whole feed container), do not treat the container itself as one block.
    const nested = [...el.children].filter(child => !isHidden(child, host) && isStructural(child) && hasLetters(normText(child.textContent)));
    if (nested.length > 1) return null;
    return hasLetters(normText(el.textContent)) ? el : null;
}

/** Detects whether a user-selected element outside the main article belongs to a repeating live feed (chat, log, list) or is a standalone box. */
export function findFeedScope(element, doc = document, host = null) {
    const view = doc.defaultView || globalThis;
    let cur = element;
    for (let depth = 0; cur && cur !== doc.body && cur !== doc.documentElement && depth < 5; depth += 1, cur = cur.parentElement) {
        const parent = cur.parentElement;
        if (!parent || parent === doc.body || parent === doc.documentElement) break;
        if (parent.matches?.(FEED_ROLES)) return { root: parent, kind: 'feed', item: cur };
        const siblings = [...parent.children].filter(child => !isHidden(child, host) && hasLetters(normText(child.textContent)));
        const sameKind = siblings.filter(child => child.tagName === cur.tagName);
        if (sameKind.length >= 2) {
            const style = view.getComputedStyle(parent);
            const scrollable = /auto|scroll/u.test(style.overflowY);
            const homogeneous = sameKind.length >= siblings.length * 0.6;
            if (scrollable || homogeneous) return { root: parent, kind: 'feed', item: cur };
        }
    }
    return { root: element, kind: 'box', item: element };
}

/** Watches dynamic page content continuously during reading and yields newly added, changed, or navigated blocks without re-reading unchanged text. */
export function createLiveWatcher({
    doc = document,
    host = null,
    scope = { root: doc.body, kind: 'article' },
    initialBlocks = [],
    debounceMs = 250,
    maxQueue = 25
} = {}) {
    const win = doc.defaultView || globalThis;
    const known = new Map();
    let activeCounts = new Map();
    const pending = [];
    const touched = new Set();
    let activeScope = { ...scope };
    const currentRoute = () => `${win.location?.pathname || ''}${win.location?.search || ''}`;
    let lastRoute = currentRoute();
    let observer = null, debounceTimer = 0, stopped = false, waiter = null;

    function countTexts(blocks) {
        const counts = new Map();
        for (const el of blocks) {
            const norm = normText(el.textContent);
            if (hasLetters(norm)) counts.set(norm, (counts.get(norm) || 0) + 1);
        }
        return counts;
    }

    function snapshot(blocks) {
        known.clear();
        for (const el of blocks) {
            const raw = el.textContent || '';
            known.set(el, { raw, norm: normText(raw) });
        }
        activeCounts = countTexts(blocks);
    }

    snapshot(initialBlocks);

    function gatherFresh() {
        const routeNow = currentRoute();
        const routeChanged = routeNow !== lastRoute;
        const allKnownGone = known.size > 0 && [...known.keys()].every(el => !el.isConnected);
        // Handle SPA view/route swap where the watched root (or all previously read blocks) was unmounted.
        if (!activeScope.root?.isConnected || (routeChanged && allKnownGone)) {
            const article = findArticle(doc);
            const blocks = article.blocks.length ? article.blocks : extractReadableBlocks(doc.body, { host });
            lastRoute = routeNow;
            if (!blocks.length) return { fresh: [], reset: false };
            activeScope = { root: article.section || doc.body, kind: 'article' };
            return { fresh: blocks, reset: routeChanged };
        }

        if (routeChanged) lastRoute = routeNow;

        let fresh;
        if (activeScope.kind === 'article') {
            fresh = findArticle(doc).blocks;
            if (!fresh.length) fresh = extractReadableBlocks(doc.body, { host });
            // Include any live-mutated readable blocks on the page (e.g. live ticker/status outside <article>) that mutated while watching.
            if (touched.size) {
                const existing = new Set(fresh);
                for (const node of touched) {
                    if (!node.isConnected) continue;
                    const liveRegion = Boolean(node.closest?.('[aria-live],[role="log"],[role="status"]'));
                    if (!liveRegion && node.closest?.('aside,footer,header,nav')) continue;
                    const inside = fresh.some(el => el === node || el.contains(node) || node.contains(el));
                    if (inside) continue;
                    const extracted = extractReadableBlocks(node, { host });
                    const candidates = extracted.length ? extracted : [atomicBlockFor(node, doc.body, host)].filter(Boolean);
                    for (const candidate of candidates) {
                        if (!existing.has(candidate) && hasLetters(normText(candidate.textContent))) {
                            existing.add(candidate);
                            fresh.push(candidate);
                        }
                    }
                }
            }
        } else if (activeScope.kind === 'feed') {
            fresh = extractReadableBlocks(activeScope.root, { host });
        } else {
            const inner = extractReadableBlocks(activeScope.root, { host });
            fresh = inner.length ? inner : (hasLetters(normText(activeScope.root.textContent)) ? [activeScope.root] : []);
        }
        return { fresh, reset: false };
    }

    function scan() {
        if (stopped) return false;
        const { fresh, reset } = gatherFresh();
        touched.clear();
        if (reset) {
            pending.length = 0;
            known.clear();
            activeCounts = new Map();
        }

        const newCounts = countTexts(fresh);
        const seenNorm = new Map();
        let addedAny = false;

        for (let i = 0; i < fresh.length; i += 1) {
            const el = fresh[i];
            const raw = el.textContent || '', norm = normText(raw);
            if (!hasLetters(norm)) continue;
            const prev = known.get(el);
            if (prev) {
                if (prev.norm !== norm) {
                    const char = suffixChar(raw, prev.raw);
                    known.set(el, { raw, norm });
                    const queued = pending.find(item => item.element === el);
                    if (queued) {
                        queued.char = queued.char > 0 && raw.startsWith(prev.raw.trimEnd()) ? queued.char : char;
                        queued.norm = norm;
                    } else {
                        pending.push({ element: el, char, norm });
                    }
                    addedAny = true;
                }
            } else {
                const used = seenNorm.get(norm) || 0;
                seenNorm.set(norm, used + 1);
                known.set(el, { raw, norm });
                // Avoid re-reading unchanged siblings after an innerHTML/SPA list re-render, while speaking genuinely new or repeated items.
                if (used >= (activeCounts.get(norm) || 0)) {
                    pending.push({ element: el, char: 0, norm });
                    addedAny = true;
                }
            }
        }

        for (const [el] of [...known]) {
            if (!el.isConnected) known.delete(el);
            else if (!normText(el.textContent)) known.set(el, { raw: '', norm: '' });
        }
        activeCounts = newCounts;

        while (pending.length > maxQueue) pending.shift();
        if ((addedAny || pending.length) && waiter) waiter.wake();
        return pending.length > 0;
    }

    function scheduleScan() {
        if (stopped) return;
        waiter?.activity();
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(scan, debounceMs);
    }

    const onRouteEvent = () => scheduleScan();

    function start() {
        if (observer || stopped) return;
        observer = new MutationObserver(records => {
            let relevant = false;
            for (const record of records) {
                if (host && (record.target === host || host.contains(record.target))) continue;
                if (record.type === 'attributes') {
                    if (record.target.nodeType === 1 && !isHidden(record.target, host) && !known.has(record.target) && hasLetters(normText(record.target.textContent))) {
                        touched.add(record.target);
                        relevant = true;
                    }
                    continue;
                }
                relevant = true;
                if (record.type === 'characterData') {
                    const block = atomicBlockFor(record.target, doc.body, host);
                    if (block) touched.add(block);
                } else {
                    for (const node of record.addedNodes) {
                        if (node.nodeType === 1 && !isHidden(node, host)) touched.add(node);
                        else if (node.nodeType === 3 && hasLetters(node.data)) {
                            const block = atomicBlockFor(node, doc.body, host);
                            if (block) touched.add(block);
                        }
                    }
                    if (!record.addedNodes.length && record.target?.nodeType === 1) {
                        const block = atomicBlockFor(record.target, doc.body, host);
                        if (block) touched.add(block);
                    }
                }
            }
            if (relevant) scheduleScan();
        });
        const target = activeScope.kind === 'article' ? doc.body : (activeScope.root?.isConnected ? activeScope.root : doc.body);
        observer.observe(target, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: LIVE_ATTRS });
        win.addEventListener('popstate', onRouteEvent);
        win.addEventListener('hashchange', onRouteEvent);
    }

    function take() {
        clearTimeout(debounceTimer);
        scan();
        // Drop items that were pruned from the DOM before playback reached them (e.g. high-velocity chat scrollback).
        while (pending.length && !pending[0].element.isConnected) pending.shift();
        if (!pending.length) return null;
        const splitAt = pending.findIndex((item, i) => i > 0 && item.char > 0);
        const batch = (splitAt > 0 ? pending.splice(0, splitAt) : pending.splice(0)).filter(item => item.element.isConnected);
        if (!batch.length) return null;
        const fresh = activeScope.kind === 'feed'
            ? extractReadableBlocks(activeScope.root, { host })
            : activeScope.kind === 'box'
                ? [activeScope.root]
                : findArticle(doc).blocks;
        const firstIdx = fresh.indexOf(batch[0].element);
        const tailOnly = firstIdx >= 0
            && batch.every((item, k) => fresh[firstIdx + k] === item.element)
            && firstIdx + batch.length === fresh.length;
        if (tailOnly) return { blocks: fresh, index: firstIdx, char: batch[0].char };
        return { blocks: batch.map(item => item.element), index: 0, char: batch[0].char };
    }

    function wait(signal, { idleMs = 15000, isInfinite = () => false, isPaused = () => false } = {}) {
        if (stopped || signal.aborted) return Promise.resolve(null);
        if (!isPaused()) {
            const ready = take();
            if (ready) return Promise.resolve(ready);
        }
        return new Promise(resolve => {
            let idle = 0, done = false;
            const finish = value => {
                if (done) return;
                done = true;
                clearTimeout(idle);
                signal.removeEventListener('abort', onAbort);
                if (waiter?.finish === finish) waiter = null;
                resolve(value);
            };
            const onAbort = () => finish(null);
            const armIdle = () => {
                clearTimeout(idle);
                if (!isInfinite()) idle = setTimeout(() => finish(null), idleMs);
            };
            const wake = () => {
                if (done || signal.aborted) return finish(null);
                if (isPaused()) return;
                const ready = take();
                if (ready) finish(ready);
            };
            waiter = { wake, activity: armIdle, armIdle, finish };
            signal.addEventListener('abort', onAbort, { once: true });
            armIdle();
        });
    }

    function refreshWait() {
        waiter?.armIdle();
        waiter?.wake();
    }

    function stop() {
        stopped = true;
        clearTimeout(debounceTimer);
        observer?.disconnect();
        observer = null;
        win.removeEventListener('popstate', onRouteEvent);
        win.removeEventListener('hashchange', onRouteEvent);
        waiter?.finish(null);
        waiter = null;
        pending.length = 0;
        touched.clear();
    }

    return { start, wait, refreshWait, stop, get scope() { return activeScope; } };
}
