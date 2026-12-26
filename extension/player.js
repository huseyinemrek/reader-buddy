// Page read-aloud controller: reuses web/aloud.js & web/spoken.js inside a Shadow DOM toolbar without touching host DOM.
import { Aloud } from './core/aloud.js';
import { letterAt, rangeOf } from './core/text.js';
import { icon } from './core/ui.js';
import { findArticle } from './article.js';
import { createSpeechBridge } from './speech-bridge.js';
import { createLiveWatcher, extractReadableBlocks, findFeedScope } from './watcher.js';
import { t } from './words.js';

const SELECTION_ROOT = 'p,li,dd,dt,blockquote,pre,figcaption,td,th,h1,h2,h3,h4,h5,h6,div,section,article,main';

const STYLE = `
:host { all: initial; }
.box { position: fixed; z-index: 2147483646; display: none; pointer-events: none; box-sizing: border-box;
    border: 1px dashed; border-radius: 2px; }
.bar { position: fixed; z-index: 2147483647; right: 16px; bottom: 16px; display: flex; align-items: center; gap: 4px;
    max-width: calc(100vw - 32px); box-sizing: border-box; padding: 6px 10px 6px 6px; border-radius: 32px;
    background: #1f1f1f; color: #f5f5f5; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
    font: 13px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color-scheme: dark; }
button { display: grid; place-items: center; flex: none; width: 32px; height: 32px; padding: 0; border: 0;
    border-radius: 50%; background: transparent; color: inherit; cursor: pointer; }
button:hover:not(:disabled) { background: rgba(255, 255, 255, 0.12); }
button:disabled { opacity: 0.4; cursor: default; }
.icon { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.play { width: 44px; height: 44px; background: linear-gradient(135deg, #FF9800 0%, #FF5722 100%); color: #fff;
    box-shadow: 0 4px 15px rgba(255, 152, 0, 0.4); transition: transform 0.3s; }
.play:hover:not(:disabled) { background: linear-gradient(135deg, #FF9800 0%, #FF5722 100%); transform: scale(1.06); }
.play[data-state="playing"] { box-shadow: 0 0 0 4px rgba(255, 152, 0, 0.35), 0 4px 15px rgba(255, 152, 0, 0.4); }
.play[aria-busy="true"] .icon { animation: spin 1s linear infinite; }
.play .icon { width: 22px; height: 22px; }
.watch[aria-pressed="true"] { color: #FF9800; background: rgba(255, 152, 0, 0.16); }
.watch[aria-pressed="true"][data-waiting="true"] { animation: pulse 1.6s ease-in-out infinite; }
select { min-width: 0; height: 30px; padding: 0 4px; border: 1px solid #484848; border-radius: 8px;
    background: #2a2a2a; color: inherit; font: inherit; }
.speed { flex: none; width: 70px; }
.engine { flex: none; max-width: 170px; }
.voice { flex: 1 1 auto; max-width: 220px; }
:focus-visible { outline: 2px solid #FF9800; outline-offset: 2px; }
@keyframes spin { to { transform: rotate(1turn); } }
@keyframes pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(255, 152, 0, 0.35); } 50% { box-shadow: 0 0 0 5px rgba(255, 152, 0, 0); } }
@media (prefers-reduced-motion: reduce) { .play, .play[aria-busy="true"] .icon, .watch[aria-pressed="true"][data-waiting="true"] { transition: none; animation: none; } }
`;

function watchIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', '12'); dot.setAttribute('cy', '12'); dot.setAttribute('r', '2');
    dot.setAttribute('fill', 'currentColor'); dot.setAttribute('stroke', 'none');
    svg.append(dot);
    for (const d of ['M8.5 15.5a5 5 0 0 1 0-7', 'M15.5 8.5a5 5 0 0 1 0 7', 'M5.6 18.4a9 9 0 0 1 0-12.8', 'M18.4 5.6a9 9 0 0 1 0 12.8']) {
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', d);
        svg.append(path);
    }
    return svg;
}

function findText(text) {
    const wanted = text.replace(/\s+/gu, '').slice(0, 80);
    if (!wanted) return;
    const places = [];
    let joined = '';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
        for (let i = 0; i < node.data.length; i++) {
            if (/\s/u.test(node.data[i])) continue;
            places.push([node, i]);
            joined += node.data[i];
        }
    }
    const at = joined.indexOf(wanted);
    if (at < 0) return;
    const range = document.createRange();
    range.setStart(...places[at]);
    const [end, offset] = places[at + wanted.length - 1];
    range.setEnd(end, offset + 1);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
}

function firstWordOnScreen(blocks) {
    const bounds = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    let best = [], run = [];
    for (const block of blocks) {
        const rect = block.getBoundingClientRect();
        if (rect.bottom > bounds.top && rect.top < bounds.bottom) run.push(block);
        else run = [];
        if (run.length > best.length) best = [...run];
    }
    const range = document.createRange();
    for (const block of best) {
        const index = blocks.indexOf(block);
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode());) {
            if (!node.textContent.trim() || node.parentElement?.closest('[aria-hidden="true"]')) continue;
            for (const match of node.textContent.matchAll(/\S+/gu)) {
                range.setStart(node, match.index);
                range.setEnd(node, match.index + match[0].length);
                const rect = range.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0 && rect.top >= bounds.top && rect.bottom <= bounds.bottom && rect.left >= bounds.left && rect.right <= bounds.right) {
                    return { index, char: letterAt(block, node, match.index) };
                }
            }
        }
    }
    return blocks.length ? { index: 0, char: 0 } : null;
}

export function createPlayer({ storage = null, speech: speechOverride = null, notify = null, idleMs = 15000, debounceMs = 250 } = {}) {
    const host = document.createElement('reader-speech');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style'); style.textContent = STYLE;
    const box = document.createElement('div'); box.className = 'box';
    const bar = document.createElement('div'); bar.className = 'bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', t('extensionUi.toolbarAria'));
    const mkBtn = (cls, label, ic) => {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = cls;
        btn.title = label; btn.setAttribute('aria-label', label);
        if (ic) btn.append(icon(ic));
        return btn;
    };
    const play = mkBtn('play', t('reader.readAloud'));
    const previous = mkBtn('prev', t('tts.prevParagraph'), 'prevTrack');
    const next = mkBtn('next', t('tts.nextParagraph'), 'nextTrack');
    const watch = mkBtn('watch', t('extensionUi.liveWatch'));
    watch.append(watchIcon());
    const speed = document.createElement('select'); speed.className = 'speed'; speed.title = t('tts.speed'); speed.setAttribute('aria-label', t('tts.speed'));
    const engine = document.createElement('select'); engine.className = 'engine'; engine.title = t('tts.source'); engine.setAttribute('aria-label', t('tts.source')); engine.hidden = true;
    const voice = document.createElement('select'); voice.className = 'voice'; voice.title = t('tts.voice'); voice.setAttribute('aria-label', t('tts.voice'));
    const close = mkBtn('close', t('tts.stop'), 'close');
    bar.append(play, previous, next, watch, speed, engine, voice, close);
    shadow.append(style, box, bar);

    const speech = speechOverride || (typeof chrome !== 'undefined' && typeof chrome.runtime?.connect === 'function' ? createSpeechBridge() : null);
    let marked = null, frame = 0, watcher = null, activeDoc = document, activeFrame = null;
    let liveWatch = Boolean(storage?.get?.('voice.liveWatch', false));
    const life = new AbortController();

    function ensureFrameHighlightStyle(doc) {
        if (!doc || doc === document || doc.querySelector('style[data-reader-speech-hl]')) return;
        const hl = doc.createElement('style');
        hl.setAttribute('data-reader-speech-hl', '');
        hl.textContent = '::highlight(word){background:rgba(255,213,79,.45);color:inherit;border-radius:2px}';
        (doc.head || doc.documentElement)?.append(hl);
    }

    function clearWordHighlights() {
        globalThis.CSS?.highlights?.delete('word');
        if (activeDoc && activeDoc !== document) activeDoc.defaultView?.CSS?.highlights?.delete('word');
    }

    function syncWatchButton() {
        const label = t(liveWatch ? 'extensionUi.liveWatchActive' : 'extensionUi.liveWatch');
        watch.setAttribute('aria-pressed', String(liveWatch));
        watch.title = label;
        watch.setAttribute('aria-label', label);
    }
    syncWatchButton();
    watch.addEventListener('click', () => {
        liveWatch = !liveWatch;
        storage?.set?.('voice.liveWatch', liveWatch);
        syncWatchButton();
        watcher?.refreshWait();
    });

    function placeBox() {
        let rect = marked?.isConnected ? marked.getBoundingClientRect() : null;
        if (rect && !rect.width) { const r = (marked.ownerDocument || document).createRange(); r.selectNodeContents(marked); rect = r.getBoundingClientRect(); }
        if (!rect?.width) { box.style.display = 'none'; return; }
        let left = rect.left, top = rect.top;
        if (activeFrame?.isConnected && marked.ownerDocument !== document) {
            const fRect = activeFrame.getBoundingClientRect();
            left += fRect.left; top += fRect.top;
        }
        const view = marked.ownerDocument?.defaultView || globalThis;
        Object.assign(box.style, {
            display: 'block', left: `${left - 3}px`, top: `${top - 3}px`,
            width: `${rect.width + 6}px`, height: `${rect.height + 6}px`, borderColor: view.getComputedStyle(marked).color
        });
    }
    const followBox = () => { if (marked && !frame) frame = requestAnimationFrame(() => { frame = 0; placeBox(); }); };
    document.addEventListener('scroll', followBox, { capture: true, passive: true, signal: life.signal });
    addEventListener('resize', followBox, { passive: true, signal: life.signal });

    const reader = {
        text: document.body,
        view: {
            blocks: [],
            blockAt: el => reader.view.blocks.find(b => b === el || b.contains(el)) || null,
            placeAt({ x, y }) {
                const caret = document.caretPositionFromPoint?.(x, y);
                const node = caret?.offsetNode;
                const offset = caret?.offset ?? 0;
                const range = !node && document.caretRangeFromPoint?.(x, y);
                const textNode = node || range?.startContainer;
                const textOffset = node ? offset : (range?.startOffset ?? 0);
                if (textNode?.nodeType !== 3) return null;
                const block = reader.view.blockAt(textNode.parentElement);
                if (!block) return null;
                const before = block.textContent.slice(0, letterAt(block, textNode, textOffset));
                return { index: reader.view.blocks.indexOf(block), char: before.length - /\S*$/u.exec(before)[0].length };
            }
        },
        get place() { return firstWordOnScreen(reader.view.blocks); },
        sees(range) {
            const doc = range.startContainer.ownerDocument || document, win = doc.defaultView || globalThis;
            const rect = range.getBoundingClientRect();
            if (!rect.width && !rect.height) return true;
            if (rect.top < 0 || rect.bottom > win.innerHeight || rect.left < -1 || rect.right > win.innerWidth + 1) return false;
            const hit = doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            const parent = range.startContainer.parentElement;
            if (!hit) return false;
            if (parent?.contains(hit) || hit.contains(range.startContainer)) return true;
            const layer = parent?.closest('.textLayer');
            return Boolean(layer) && hit.closest('.textLayer') === layer;
        },
        markWord(range) {
            clearWordHighlights();
            if (!range) return;
            const win = range.startContainer.ownerDocument?.defaultView || globalThis;
            if (win.CSS?.highlights && win.Highlight) win.CSS.highlights.set('word', new win.Highlight(range));
        },
        follow({ index, char }) {
            const block = reader.view.blocks[index];
            if (!block) return;
            if (block.ownerDocument !== document) {
                block.scrollIntoView({ block: 'center', behavior: 'instant' });
                placeBox();
                return;
            }
            const rect = rangeOf(block, char, char + 1).getBoundingClientRect();
            const by = rect.top - innerHeight / 3;
            if (Math.abs(by) < 1) return;
            const y = scrollY;
            scrollBy({ top: by, behavior: 'instant' });
            if (scrollY === y) block.scrollIntoView({ block: 'center', behavior: 'instant' });
            placeBox();
        },
        async more(at, signal) {
            if (!watcher || !at) return null;
            watch.dataset.waiting = 'true';
            try {
                const next = await watcher.wait(signal, {
                    idleMs,
                    isInfinite: () => liveWatch,
                    isPaused: () => aloud.state === 'paused'
                });
                if (!next) return null;
                reader.view.blocks = next.blocks;
                return { index: next.index, char: next.char };
            } finally {
                delete watch.dataset.waiting;
            }
        }
    };

    const aloud = new Aloud(reader, {
        signal: life.signal,
        storage: storage || { get: (_, fallback) => fallback, set: () => {} },
        speech,
        markBlock: block => { marked = block; placeBox(); },
        notify: notify || (msg => console.warn('Ink Reader:', msg)),
        controls: { toggle: play, prevBtn: previous, nextBtn: next, stopBtn: null, speed, source: engine, sourceRow: engine, voice },
        onState: state => { if (state === 'playing') watcher?.refreshWait(); }
    });

    function activeSelection() {
        const top = document.getSelection();
        if (top?.rangeCount && !top.isCollapsed) return { sel: top, doc: document, frameEl: null };
        for (const frameEl of document.querySelectorAll('iframe')) {
            try {
                const doc = frameEl.contentDocument, sel = doc?.getSelection?.();
                if (sel?.rangeCount && !sel.isCollapsed) return { sel, doc, frameEl };
            } catch { /* Cross-origin iframe; inaccessible by design. */ }
        }
        return null;
    }

    function selectionPlace(blocks) {
        const found = activeSelection();
        if (!found) return null;
        const { sel, doc, frameEl } = found;
        const range = sel.getRangeAt(0);
        const container = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
        const block = doc === document ? blocks.find(b => b === container || b.contains(container)) : null;
        if (block) return { block, char: letterAt(block, range.startContainer, range.startOffset), inside: true, doc, frameEl, sel };
        const fallback = container?.closest?.(SELECTION_ROOT) || container || doc.body;
        return { block: fallback, char: letterAt(fallback, range.startContainer, range.startOffset), inside: false, doc, frameEl, sel };
    }

    function begin(fromSelection = false) {
        watcher?.stop();
        watcher = null;
        clearWordHighlights();
        const pdf = document.contentType === 'application/pdf' ? document.querySelector('.reader-pdf-text') : null;
        const article = pdf ? { section: pdf, blocks: [...pdf.querySelectorAll('.reader-pdf-block')].length ? [...pdf.querySelectorAll('.reader-pdf-block')] : [pdf] } : findArticle(document);
        const picked = selectionPlace(article.blocks);
        activeDoc = picked?.doc || document;
        activeFrame = picked?.frameEl || null;
        if (activeDoc !== document) ensureFrameHighlightStyle(activeDoc);
        let blocks, scope = null, startBlock = null, startChar = 0;
        if (pdf) {
            blocks = article.blocks;
            if (picked) { startBlock = picked.block; startChar = picked.char; }
        } else if (picked && !picked.inside) {
            const feed = findFeedScope(picked.block, activeDoc, host);
            scope = { root: feed.root, kind: feed.kind };
            const found = feed.kind === 'feed' ? extractReadableBlocks(feed.root, { host }) : [picked.block];
            blocks = found.length ? found : [picked.block];
            startBlock = blocks.find(b => b === picked.block || b.contains(picked.block) || picked.block.contains(b)) || blocks[0];
            startChar = startBlock === picked.block ? picked.char : 0;
        } else {
            blocks = article.blocks.length ? article.blocks : extractReadableBlocks(document.body, { host });
            scope = { root: article.section || document.body, kind: 'article' };
            if (picked) { startBlock = picked.block; startChar = picked.char; }
        }
        reader.view.blocks = blocks;
        if (scope) {
            watcher = createLiveWatcher({ doc: activeDoc, host, scope, initialBlocks: blocks, debounceMs });
            watcher.start();
        }
        if (!host.isConnected) document.documentElement.append(host);
        if (picked) {
            picked.sel.removeAllRanges();
            void aloud.read({ index: Math.max(0, reader.view.blocks.indexOf(startBlock)), char: startChar });
            return;
        }
        if (fromSelection) return;
        const start = firstWordOnScreen(reader.view.blocks);
        if (!start && reader.view.blocks.length) reader.view.blocks[0].scrollIntoView({ block: 'center', behavior: 'instant' });
        void aloud.read(start || { index: 0, char: 0 });
    }

    close.addEventListener('click', () => run('stop'));
    life.signal.addEventListener('abort', () => { watcher?.stop(); watcher = null; }, { once: true });

    function run(order) {
        const { command, text } = typeof order === 'string' ? { command: order } : order;
        if (text && document.getSelection()?.isCollapsed !== false) findText(text);
        if (command === 'stop') {
            watcher?.stop();
            watcher = null;
            aloud.stop();
            marked = null;
            box.style.display = 'none';
            host.remove();
            return;
        }
        if (command === 'toggle' && aloud.state !== 'idle') {
            const sel = document.getSelection();
            if (sel && !sel.isCollapsed) return begin(true);
            return aloud.press();
        }
        return begin(command === 'start');
    }

    return run;
}
