// Edge Read Aloud integration: starts Edge at the reader's place, keeps the page following it, and records position
// without mutating the book's DOM. Edge exposes no API, so its transient .msreadout-* highlight spans are observed.
import { keyOf } from './view.js';

const SKIP_SELECTOR = 'style, script, [data-reader-ui]';

export function speechHighlight(root = document) {
    return root?.querySelector('.msreadout-word-highlight') || root?.querySelector('.msreadout-line-highlight') || null;
}

function wordFrom(node, offset) {
    const match = [...node.textContent.matchAll(/\S+/gu)].find(word => word.index + word[0].length > offset);
    if (!match) return null;
    const range = node.ownerDocument.createRange();
    range.setStart(node, match.index);
    range.setEnd(node, match.index + match[0].length);
    return range;
}

/** Character offset of Edge's highlight inside `block` (survives Edge splitting and re-normalizing text nodes). */
function speechPosition(highlight, block) {
    const host = block || highlight.parentElement;
    const range = highlight.ownerDocument.createRange();
    range.setStart(host, 0);
    range.setEndBefore(highlight);
    return { block: host, offset: range.toString().length };
}

/** Live Range for the word at a captured `speechPosition`. */
function speechPositionWord(position) {
    if (!position?.block?.isConnected) return null;
    const walker = position.block.ownerDocument.createTreeWalker(position.block, NodeFilter.SHOW_TEXT);
    let remaining = position.offset;
    for (let node; (node = walker.nextNode());) {
        if (remaining < node.length) return wordFrom(node, remaining);
        remaining -= node.length;
    }
    return null;
}

/** True when no readable book text precedes `highlight` inside `container`. */
function speechStartsContainer(container, highlight) {
    const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
        if (highlight.contains(node)) return true;
        if (node.textContent.trim() && !node.parentElement?.closest(SKIP_SELECTOR)) return false;
    }
    return false;
}

/** True when Edge jumped backwards over book text, meaning it restarted from its default point. */
function speechRestarted(previous, highlight, block) {
    if (!previous?.block?.isConnected) return true;
    const target = block || highlight.parentElement;
    if (target === previous.block || target.contains(previous.block) || previous.block.contains(target)) return false;
    if (previous.block.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) return false;
    const range = target.ownerDocument.createRange();
    range.setStartAfter(target);
    range.setEndBefore(previous.block);
    return Boolean(range.toString().trim());
}

function within(rect, box) {
    return rect.width > 0 && rect.height > 0 &&
        rect.left >= box.left - 1 && rect.right <= box.right + 1 &&
        rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
}

function wordOnScreen(range, bounds, scope = null) {
    const rects = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
    const rect = rects.find(r => within(r, bounds)) || range.getBoundingClientRect();
    if (!within(rect, bounds)) return false;
    const parent = range.startContainer.parentElement;
    const hit = parent?.ownerDocument.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (!hit) return false;
    return parent.contains(hit) || hit.contains(range.startContainer) || Boolean(scope?.contains(hit));
}

function firstVisibleWord(blocks, bounds) {
    const doc = blocks.find(Boolean)?.ownerDocument;
    if (!doc) return null;
    const range = doc.createRange();
    const touches = rect => rect.right > bounds.left && rect.left < bounds.right && rect.bottom > bounds.top && rect.top < bounds.bottom;
    for (const block of blocks) {
        if (!block || !touches(block.getBoundingClientRect())) continue;
        const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode());) {
            if (!node.textContent.trim() || node.parentElement?.closest('[aria-hidden="true"]')) continue;
            range.selectNodeContents(node);
            if (![...range.getClientRects()].some(touches)) continue;
            for (const match of node.textContent.matchAll(/\S+/gu)) {
                range.setStart(node, match.index);
                range.setEnd(node, match.index + match[0].length);
                if (wordOnScreen(range, bounds, block)) return range.cloneRange();
            }
        }
    }
    return null;
}

/** Edge moves to a selection made while it speaks and clears it; clean up if Edge ignores it. */
function selectForSpeech(range) {
    const selection = range.startContainer.ownerDocument.getSelection();
    const text = range.toString();
    selection.removeAllRanges();
    selection.addRange(range);
    setTimeout(() => {
        if (selection.rangeCount && !selection.isCollapsed && selection.toString() === text) selection.removeAllRanges();
    }, 2000);
}

/** Watches Edge's built-in Read Aloud on an open `Reader` without mutating book DOM. */
export function watchEdgeAloud(reader, { signal } = {}) {
    const doc = reader.text.ownerDocument, { screen } = reader.view;
    let lastHighlight = null, resume = null, redirected = false, near = true, ownScroll = false;
    let savedView = { left: screen.scrollLeft, top: screen.scrollTop, place: reader.place, leaf: reader.view.leaf };

    const screenBounds = () => {
        const box = screen.getBoundingClientRect();
        return { left: Math.max(0, box.left), right: Math.min(innerWidth, box.right), top: Math.max(0, box.top), bottom: Math.min(innerHeight, box.bottom) };
    };

    const isDefaultStart = (highlight, block) => {
        if (!reader.text.contains(highlight)) {
            return Boolean(highlight.compareDocumentPosition(reader.text) & Node.DOCUMENT_POSITION_FOLLOWING);
        }
        const h1 = highlight.closest('h1');
        if (h1 && h1 === doc.querySelector('h1')) return true;
        return speechStartsContainer(reader.text, highlight) && block === reader.view.blocks[0];
    };

    function follow(highlight) {
        const leaf = reader.view.single && highlight.closest('.leaf');
        const switched = Boolean(leaf && leaf !== reader.view.leaf);
        ownScroll = true;
        try {
            if (switched) reader.view.showLeaf(leaf);
            const box = screen.getBoundingClientRect(), rect = highlight.getBoundingClientRect();
            if (!rect.width && !rect.height) return;
            if (reader.view.paged) {
                const width = Math.max(1, screen.clientWidth);
                const column = Math.max(0, Math.floor((rect.left - box.left + screen.scrollLeft) / width));
                if (column !== Math.round(screen.scrollLeft / width)) screen.scrollLeft = column * width;
            } else if ((near || switched) && (rect.top < box.top + 8 || rect.bottom > box.bottom - 8)) {
                screen.scrollBy({ top: rect.top - (box.top + box.height / 3), behavior: 'instant' });
            }
        } finally {
            queueMicrotask(() => { ownScroll = false; });
        }
    }

    function redirect(fresh, snapshot) {
        const bounds = screenBounds();
        const highlight = speechHighlight(doc);
        if (!highlight || !reader.ready) return;
        const inBook = reader.text.contains(highlight);
        ownScroll = true;
        try {
            // Restore the reader's view before testing visibility, because Edge may already have jumped before this microtask.
            if (snapshot.place && reader.view.paged) reader.view.goTo(snapshot.place);
            else {
                if (reader.view.single) {
                    const leaf = snapshot.leaf?.isConnected ? snapshot.leaf : reader.view.find(snapshot.place)?.closest('.leaf');
                    if (leaf) reader.view.showLeaf(leaf);
                }
                screen.scrollLeft = snapshot.left;
                screen.scrollTop = snapshot.top;
            }
            const spoken = doc.createRange();
            spoken.selectNodeContents(highlight);
            // A fresh start already inside visible book text is the reader's own "Read aloud from here".
            if (fresh && inBook && wordOnScreen(spoken, bounds)) { redirected = false; return; }
            const lastWord = fresh ? null : speechPositionWord(resume);
            const word = (lastWord && wordOnScreen(lastWord, bounds) ? lastWord : null)
                || (inBook && wordOnScreen(spoken, bounds) ? null : firstVisibleWord(reader.view.blocks, bounds));
            if (!word) { redirected = false; return; }
            selectForSpeech(word);
            redirected = true;
        } finally {
            queueMicrotask(() => { ownScroll = false; });
        }
    }

    screen.addEventListener('scroll', () => {
        if (ownScroll || redirected) return;
        savedView = { left: screen.scrollLeft, top: screen.scrollTop, place: reader.place, leaf: reader.view.leaf };
        const highlight = speechHighlight(doc);
        if (highlight && reader.text.contains(highlight)) {
            const range = doc.createRange();
            range.selectNodeContents(highlight);
            near = wordOnScreen(range, screenBounds());
        }
    }, { passive: true, signal });

    const observer = new MutationObserver(() => {
        if (!reader.ready) return;
        const highlight = speechHighlight(doc);
        if (highlight === lastHighlight) return;
        const fresh = !lastHighlight;
        lastHighlight = highlight;
        if (!highlight) { redirected = false; near = true; return; }

        const inBook = reader.text.contains(highlight);
        const block = inBook ? reader.view.blockAt(highlight) : null;
        if (fresh || (isDefaultStart(highlight, block) && (!inBook || speechRestarted(resume, highlight, block)))) {
            if (fresh || !redirected) redirect(fresh, savedView);
            return;
        }
        redirected = false;
        if (!inBook || !block) return;
        const pos = speechPosition(highlight, block);
        resume = pos;
        follow(highlight);
        const id = keyOf(block), index = reader.view.indexes.get(id);
        if (index !== undefined) {
            const place = { block: id, char: pos.offset, index };
            reader.place = place;
            reader.tell(place);
            savedView = { left: screen.scrollLeft, top: screen.scrollTop, place, leaf: reader.view.leaf };
        }
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    signal?.addEventListener('abort', () => observer.disconnect(), { once: true });
    return () => observer.disconnect();
}
