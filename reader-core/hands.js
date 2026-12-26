// Turning pages with the keyboard, the wheel and a finger/mouse drag, selection popup, and the hiding top bar.
const STEPS = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }, WHEEL_REST = 260;
const NOT_A_SWIPE = 'a, button, input, select, textarea, [role="separator"], .originals-pane';

/** True when an ancestor inside `screen` scrolls horizontally itself (such as a wide table or code block). */
function scrollsSideways(target, screen) {
    for (let element = target; element && element !== screen; element = element.parentElement) {
        const overflow = getComputedStyle(element).overflowX;
        if ((overflow === 'auto' || overflow === 'scroll') && element.scrollWidth > element.clientWidth + 1) return true;
    }
    return false;
}

/** `keys` runs what a key stands for (unless it answers false); `ctrl+` before its name when it is held. */
export function listen(view, { signal, keys, source, isBusy = () => false }) {
    const { screen } = view;
    let gesture = null, swipedAt = -1, turned = 0, wheeled = 0;

    addEventListener('keydown', event => {
        if (document.querySelector('dialog[open]') || event.altKey || isBusy()) return;
        const held = event.ctrlKey || event.metaKey;
        const inField = event.target.matches?.('input, textarea, select, [contenteditable="true"]');
        const run = (held || !inField) && keys[`${held ? 'ctrl+' : ''}${event.key.toLowerCase()}`];
        if (run && run(event) !== false) { event.preventDefault(); return; }
        if (held || inField || event.target.matches?.('[role=separator]')) return;
        const space = event.key === ' ' && !event.target.closest?.('button, a'), by = space ? (event.shiftKey ? -1 : 1) : STEPS[event.key];
        if (!by || !view.paged && !view.single && event.key.startsWith('Arrow')) return;
        event.preventDefault();
        if (event.key.startsWith('Arrow')) view.turn(by); else view.step(by);
    }, { signal });

    const wheel = event => {
        if (event.ctrlKey || event.metaKey || event.defaultPrevented) return;
        if (view.single) {
            // The page scrolls; a push that begins where it ends turns to the next one.
            const by = Math.sign(event.deltaY), fresh = !wheeled || event.timeStamp - wheeled > WHEEL_REST;
            wheeled = event.timeStamp;
            if (by && fresh && view.atEdge(by, event.currentTarget)) { event.preventDefault(); view.turnLeaf(by); }
            return;
        }
        if (!view.paged || scrollsSideways(event.target, screen)) return;
        const by = Math.sign(Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX);
        if (!by) return;
        event.preventDefault();
        if (event.timeStamp - turned > WHEEL_REST) { turned = event.timeStamp; view.step(by); }   // one turn for one push of the wheel
    };
    screen.addEventListener('wheel', wheel, { passive: false, signal });
    source?.addEventListener('wheel', wheel, { passive: false, signal });

    screen.addEventListener('pointerdown', event => {
        gesture = null;
        const mouse = event.pointerType === 'mouse';
        if (!event.isPrimary || !view.paged && !view.single || isBusy() || !(event.target instanceof Element) ||
            (mouse && (event.button !== 0 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey)) ||
            event.target.closest(NOT_A_SWIPE) || scrollsSideways(event.target, screen)) return;
        gesture = { id: event.pointerId, mouse, x: event.clientX, y: event.clientY, time: event.timeStamp };
    }, { signal });

    addEventListener('pointercancel', () => { gesture = null; }, { signal });
    addEventListener('pointerup', event => {
        const start = gesture;
        gesture = null;
        if (!start || event.pointerId !== start.id || !view.paged && !view.single || isBusy()) return;
        const dx = event.clientX - start.x, dy = event.clientY - start.y;
        if (Math.abs(dx) < 1.5 * Math.abs(dy)) return;
        const selection = getSelection();
        // A mouse drag over text selects it: only a quick flick, or a drag that selected nothing, is a swipe.
        const swipe = start.mouse
            ? Math.abs(dx) >= 80 && (selection.isCollapsed || event.timeStamp - start.time <= 300)
            : Math.abs(dx) >= 40 && event.timeStamp - start.time <= 1000;
        if (!swipe) return;
        if (start.mouse) {
            if (!selection.isCollapsed) selection.removeAllRanges();
            swipedAt = event.timeStamp;
        }
        view.turn(dx < 0 ? 1 : -1);
    }, { signal });

    // The click that ends a mouse swipe is not a click on the page.
    screen.addEventListener('click', event => {
        if (swipedAt >= 0 && event.timeStamp - swipedAt < 500) { event.stopPropagation(); event.preventDefault(); }
        swipedAt = -1;
    }, { capture: true, signal });
}

/** Shows `button` beside the text the reader chose in the book. */
export function followChoice(view, button, { signal, isBusy = () => false }) {
    let dragging = false, pending = 0;
    const cancel = () => { if (pending) { cancelAnimationFrame(pending); pending = 0; } };
    const place = () => {
        if (dragging || isBusy()) { button.hidden = true; return; }
        const chosen = getSelection(), range = chosen.rangeCount && chosen.toString().trim() && chosen.getRangeAt(0);
        button.hidden = !range || !view.text.contains(range.commonAncestorContainer);
        if (button.hidden) return;
        const rect = range.getBoundingClientRect(), box = view.screen.getBoundingClientRect();
        if ((!rect.width && !rect.height) || rect.bottom < box.top || rect.top > box.bottom) { button.hidden = true; return; }
        const width = button.offsetWidth, height = button.offsetHeight, pad = 10, gap = 14, half = width / 2 + pad;
        const left = half * 2 >= innerWidth ? innerWidth / 2 : Math.min(innerWidth - half, Math.max(half, rect.left + rect.width / 2));
        const above = rect.top - height - gap, below = rect.bottom + gap;
        const top = above >= Math.max(pad, box.top)
            ? above
            : below + height <= innerHeight - pad
                ? below
                : Math.max(pad, Math.min(innerHeight - height - pad, above));
        button.style.left = `${left}px`;
        button.style.top = `${top}px`;
    };
    const release = () => {
        if (!dragging) return;
        dragging = false;
        cancel();
        pending = requestAnimationFrame(() => { pending = 0; place(); });
    };
    document.addEventListener('pointerdown', event => {
        if (button.contains(event.target) || !event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
        cancel();
        dragging = true;
        button.hidden = true;
    }, { signal });
    addEventListener('pointerup', release, { signal });
    addEventListener('pointercancel', release, { signal });
    addEventListener('blur', release, { signal });
    document.addEventListener('selectionchange', place, { signal });
    view.screen.addEventListener('scroll', place, { passive: true, signal });
    addEventListener('resize', place, { passive: true, signal });
    signal.addEventListener('abort', cancel);
}

/**
 * The bar over the text covers its first lines, so it comes only when it is asked for: the mouse at the top edge, or a click
 * in the middle of the page. It goes when the mouse leaves it or the reading goes on.
 */
export function tuckAway(bar, hitStrip, screen, { signal, isBusy = () => false }) {
    let from = 0, before = null, leaving = 0;
    const show = shown => { clearTimeout(leaving); bar.classList.toggle('shown', shown); from = screen.scrollTop + screen.scrollLeft; };
    const hideUnlessHovered = () => { if (bar.classList.contains('shown') && !bar.matches(':hover, :focus-within') && !hitStrip.matches(':hover')) show(false); };

    hitStrip.addEventListener('pointerenter', () => { if (!isBusy()) show(true); }, { signal });
    bar.addEventListener('pointerenter', () => clearTimeout(leaving), { signal });
    for (const element of [bar, hitStrip]) {
        element.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') { clearTimeout(leaving); leaving = setTimeout(hideUnlessHovered, 400); } }, { signal });
    }
    addEventListener('pointermove', event => { if (!isBusy() && event.pointerType === 'mouse' && event.clientY < 14 && innerWidth > 768) show(true); }, { passive: true, signal });

    screen.addEventListener('click', event => {
        if (isBusy() || event.detail > 1 || event.defaultPrevented || event.target.closest('a, button, input, select, [role="separator"]') || getSelection().toString()) return;
        const box = screen.getBoundingClientRect(), across = event.clientX - box.left;
        if (across < box.width * 0.25 || across > box.width * 0.75) return;
        before = bar.classList.contains('shown');
        show(!before);
    }, { signal });
    screen.addEventListener('dblclick', () => { if (before !== null) { show(before); before = null; } }, { signal });   // it chose a word
    screen.addEventListener('scroll', () => { if (Math.abs(screen.scrollTop + screen.scrollLeft - from) > 60) hideUnlessHovered(); }, { passive: true, signal });
    signal.addEventListener('abort', () => clearTimeout(leaving));
    return show;
}
