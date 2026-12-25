// Drag/touch/keyboard reordering for library book cards with FLIP animations and cleanup.
import { useEffect, useRef } from 'react';

const FAR_ENOUGH = 6;
const HOLD = 320;
const EDGE = 70;
const SLIDE = { duration: 170, easing: 'cubic-bezier(.2, .8, .2, 1)' };
const STEPS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function putAt(cards, card, over) {
    const before = isCalm() ? [] : cards.filter(other => other !== card).map(other => [other, other.getBoundingClientRect()]);
    if (card.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING) over.after(card);
    else over.before(card);
    for (const [other, was] of before) {
        const now = other.getBoundingClientRect(), x = was.left - now.left, y = was.top - now.top;
        if (x || y) other.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], SLIDE);
    }
}

/** The card whose place the pointer is over: where it comes to rest, for one that is still sliding passes under a pointer that does not move. */
function cardAt(grid, cards, { x, y }) {
    const box = grid.getBoundingClientRect(), left = x - box.left + grid.offsetLeft, top = y - box.top + grid.offsetTop;
    return cards.find(({ offsetLeft, offsetTop, offsetWidth, offsetHeight }) => left >= offsetLeft && left < offsetLeft + offsetWidth && top >= offsetTop && top < offsetTop + offsetHeight);
}

export function useSortable(gridRef, { onMove, enabled = true } = {}) {
    const onMoveRef = useRef(onMove);
    const enabledRef = useRef(enabled);
    onMoveRef.current = onMove;
    enabledRef.current = enabled;

    useEffect(() => {
        const grid = gridRef.current;
        if (!grid) return;
        const controller = new AbortController();
        const { signal } = controller;
        const cards = () => [...grid.querySelectorAll('[data-id]')];
        const ids = () => cards().map(card => card.dataset.id);
        let held = null;

        function lift() {
            const { card, start } = held;
            const picture = card.querySelector('.cover');
            if (!picture) { held = null; return; }
            const box = picture.getBoundingClientRect();
            const ghost = picture.cloneNode(true);
            ghost.classList.add('ghost');
            Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
            document.body.append(ghost);
            grid.setPointerCapture?.(held.pointer);
            card.classList.add('lifted');
            Object.assign(held, { ghost, children: [...grid.childNodes], order: ids().join(), at: held.at || start });
            follow();
        }

        function aim() {
            const { card, ghost, start, at } = held;
            ghost.style.transform = `translate(${at.x - start.x}px, ${at.y - start.y}px) scale(1.04)`;
            const all = cards(), over = cardAt(grid, all, at);
            if (over && over !== card) putAt(all, card, over);
        }

        function follow() {
            if (!held?.ghost) return;
            aim();
            const { at } = held;
            const pull = at.y < EDGE ? at.y - EDGE : Math.max(0, at.y - innerHeight + EDGE);
            if (pull) scrollBy(0, pull / 5);
            held.frame = requestAnimationFrame(follow);
        }

        function release(keep) {
            if (!held) return;
            if (keep && held.ghost) aim();
            const { card, ghost, children, order, timer, frame } = held;
            clearTimeout(timer);
            cancelAnimationFrame(frame);
            held = null;
            if (!ghost) return;
            if (!keep) grid.replaceChildren(...children);
            ghost.remove();
            card.classList.remove('lifted');
            const swallow = event => { event.preventDefault(); event.stopPropagation(); };
            addEventListener('click', swallow, { capture: true, once: true });
            setTimeout(() => removeEventListener('click', swallow, true));
            if (keep && ids().join() !== order) onMoveRef.current?.(ids());
        }

        signal.addEventListener('abort', () => release(false));
        grid.addEventListener('dragstart', event => event.preventDefault(), { signal });
        grid.addEventListener('pointerdown', event => {
            const card = event.target.closest('[data-id]');
            release(false);
            if (!card || !enabledRef.current || event.button || !event.isPrimary || event.target.closest('button')) return;
            held = { card, pointer: event.pointerId, byHand: event.pointerType !== 'mouse', start: { x: event.clientX, y: event.clientY } };
            if (held.byHand) held.timer = setTimeout(lift, HOLD);
        }, { signal });
        addEventListener('pointermove', event => {
            if (event.pointerId !== held?.pointer) return;
            if (!event.buttons) { release(false); return; }
            held.at = { x: event.clientX, y: event.clientY };
            if (held.ghost || Math.hypot(held.at.x - held.start.x, held.at.y - held.start.y) < FAR_ENOUGH) return;
            if (held.byHand) release(false); else lift();
        }, { signal });
        addEventListener('pointerup', event => {
            if (event.pointerId !== held?.pointer) return;
            held.at = { x: event.clientX, y: event.clientY };
            release(true);
        }, { signal });
        addEventListener('pointercancel', event => { if (event.pointerId === held?.pointer) release(false); }, { signal });
        grid.addEventListener('touchmove', event => { if (held?.ghost) event.preventDefault(); }, { passive: false, signal });
        grid.addEventListener('contextmenu', event => { if (held?.ghost) event.preventDefault(); }, { signal });
        addEventListener('keydown', event => {
            if (event.key === 'Escape' && held?.ghost) { release(false); return; }
            const card = event.target.closest?.('[data-id]'), step = STEPS[event.key], all = cards(), over = all[all.indexOf(card) + step];
            if (!step || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || !card || !grid.contains(card) || !over || !enabledRef.current) return;
            event.preventDefault();
            putAt(all, card, over);
            event.target.focus();
            onMoveRef.current?.(ids());
        }, { signal });

        return () => controller.abort();
    }, [gridRef]);
}
