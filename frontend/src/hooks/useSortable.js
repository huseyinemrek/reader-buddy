// Drag/touch/keyboard reordering and folder-like drag-to-stack series creation for library book cards.
import { useEffect, useRef } from 'react';

const FAR_ENOUGH = 6;
const HOLD = 320;
const STACK_HOLD = 220;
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

function putGroupAt(cards, group, over) {
    const before = isCalm() ? [] : cards.filter(other => !group.includes(other)).map(other => [other, other.getBoundingClientRect()]);
    const anchor = group[0];
    if (anchor.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING) over.after(...group);
    else over.before(...group);
    for (const [other, was] of before) {
        const now = other.getBoundingClientRect(), x = was.left - now.left, y = was.top - now.top;
        if (x || y) other.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], SLIDE);
    }
}

/** The direct-child card whose place the pointer is over: where it comes to rest, for one that is still sliding passes under a pointer that does not move. */
function cardAt(grid, cards, { x, y }) {
    const box = grid.getBoundingClientRect(), left = x - box.left + grid.offsetLeft, top = y - box.top + grid.offsetTop;
    return cards.find(({ offsetLeft, offsetTop, offsetWidth, offsetHeight }) => left >= offsetLeft && left < offsetLeft + offsetWidth && top >= offsetTop && top < offsetTop + offsetHeight);
}

function targetZone(card, { x, y }) {
    const isList = Boolean(card.closest('.library-grid[data-view="list"]'));
    if (card.classList.contains('series-block') || isList) {
        const rect = card.getBoundingClientRect();
        const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
        return { inside, rect, vertical: true };
    }
    const cover = card.querySelector('.cover');
    if (!cover) return { inside: false, rect: null, vertical: false };
    const rect = cover.getBoundingClientRect();
    const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    return { inside, rect, vertical: false };
}

function makeGhost(card, start, groupName = '', groupCount = 0) {
    if (groupName) {
        const ghost = document.createElement('div');
        ghost.className = 'ghost series-block-ghost';
        const label = document.createElement('span');
        label.className = 'series-block-ghost-name';
        label.textContent = groupName;
        const badge = document.createElement('span');
        badge.className = 'series-block-ghost-count';
        badge.textContent = String(groupCount);
        ghost.append(label, badge);
        Object.assign(ghost.style, { left: `${start.x - 100}px`, top: `${start.y - 20}px` });
        return ghost;
    }
    const picture = card.querySelector('.cover');
    if (!picture) return null;
    const box = picture.getBoundingClientRect();
    const ghost = picture.cloneNode(true);
    ghost.classList.add('ghost');
    Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    return ghost;
}

export function useSortable(gridRef, { onMove, onStack, stackLabel, enabled = true, canStack = false, nested = false } = {}) {
    const onMoveRef = useRef(onMove);
    const onStackRef = useRef(onStack);
    const stackLabelRef = useRef(stackLabel);
    const enabledRef = useRef(enabled);
    const canStackRef = useRef(canStack);
    onMoveRef.current = onMove;
    onStackRef.current = onStack;
    stackLabelRef.current = stackLabel;
    enabledRef.current = enabled;
    canStackRef.current = canStack;

    useEffect(() => {
        const grid = gridRef.current;
        if (!grid) return;
        const controller = new AbortController();
        const { signal } = controller;
        const cards = () => [...grid.querySelectorAll(':scope > [data-id]')];
        const ids = () => cards().map(card => card.dataset.id);
        let held = null;

        function clearStack() {
            if (!held) return;
            if (held.stackTarget) {
                held.stackTarget.classList.remove('stack-target');
                held.stackTarget = null;
            }
            if (held.badge) {
                held.badge.remove();
                held.badge = null;
            }
            held.ghost?.classList.remove('stacking');
        }

        function showBadge(rect, text, at) {
            if (!held) return;
            if (!held.badge) {
                const badge = document.createElement('div');
                badge.className = 'stack-badge';
                badge.setAttribute('role', 'status');
                document.body.append(badge);
                held.badge = badge;
            }
            if (held.badge.textContent !== text) held.badge.textContent = text;
            const cx = Math.max(90, Math.min(innerWidth - 90, rect.width > 360 ? at.x : rect.left + rect.width / 2));
            const top = Math.max(16, Math.min(innerHeight - 24, rect.height > 320 ? at.y - 34 : rect.top + rect.height * 0.42));
            held.badge.style.left = `${cx}px`;
            held.badge.style.top = `${top}px`;
        }

        function activateStack(target, rect, at) {
            if (!held) return;
            if (held.stackTarget && held.stackTarget !== target) held.stackTarget.classList.remove('stack-target');
            held.stackTarget = target;
            target.classList.add('stack-target');
            held.ghost?.classList.add('stacking');
            const label = stackLabelRef.current?.({ dragged: held.card, target }) || '';
            if (label) showBadge(rect, label, at);
        }

        function lift() {
            const { card, start, groupName } = held;
            const group = groupName ? cards().filter(el => el.dataset.series === groupName) : [card];
            const ghost = makeGhost(card, held.at || start, groupName, group.length);
            if (!ghost) { held = null; return; }
            document.body.append(ghost);
            grid.setPointerCapture?.(held.pointer);
            if (groupName) group.forEach(el => el.classList.add('lifted-group'));
            else card.classList.add('lifted');
            Object.assign(held, {
                group, ghost, children: [...grid.childNodes], order: ids().join(), at: held.at || start,
                hover: null, stackTarget: null, badge: null
            });
            follow();
        }

        function aim(committing = false) {
            const { card, group, groupName, ghost, start, at } = held;
            const all = cards();
            const over = cardAt(grid, all, at);
            const cardSeries = card.dataset.series || '';
            const overSeries = over?.dataset.series || '';
            const stackable = canStackRef.current && !groupName && card.dataset.itemType !== 'series';

            if (over && !group.includes(over)) {
                // Moving a whole inline series group skips over another series cleanly as one block.
                const targetBoundary = groupName && overSeries
                    ? (() => {
                        const mates = all.filter(el => el.dataset.series === overSeries);
                        const after = Boolean(card.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING);
                        return after ? mates[mates.length - 1] : mates[0];
                    })()
                    : over;
                if (stackable) {
                    const zone = targetZone(over, at);
                    const sameSeries = Boolean(cardSeries && cardSeries === overSeries);
                    if (sameSeries) {
                        clearStack();
                        held.hover = null;
                        putAt(all, card, over);
                    } else {
                        const following = Boolean(card.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING);
                        const farEdge = !zone.rect
                            || (zone.vertical
                                ? (following ? at.y > zone.rect.bottom - 12 : at.y < zone.rect.top + 12)
                                : (following ? at.x > zone.rect.right - zone.rect.width * 0.2 : at.x < zone.rect.left + zone.rect.width * 0.2) || at.y > zone.rect.bottom);
                        if (zone.inside && !farEdge && !committing) {
                            if (held.stackTarget === over) {
                                activateStack(over, zone.rect, at);
                            } else if (held.hover?.target !== over) {
                                held.hover = { target: over, since: performance.now() };
                            } else if (performance.now() - held.hover.since >= STACK_HOLD) {
                                activateStack(over, zone.rect, at);
                            }
                        } else {
                            clearStack();
                            held.hover = null;
                            putAt(all, card, over);
                        }
                    }
                } else {
                    clearStack();
                    held.hover = null;
                    if (groupName) putGroupAt(all, group, targetBoundary);
                    else putAt(all, card, over);
                }
            } else {
                held.hover = null;
                clearStack();
            }

            ghost.style.transform = held.stackTarget
                ? `translate(${at.x - start.x}px, ${at.y - start.y}px) scale(0.9) rotate(-3deg)`
                : `translate(${at.x - start.x}px, ${at.y - start.y}px) scale(1.04)`;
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
            if (keep && held.ghost && !held.stackTarget) aim(true);
            const { card, group, ghost, children, order, timer, frame, stackTarget } = held;
            clearTimeout(timer);
            cancelAnimationFrame(frame);
            clearStack();
            held = null;
            if (!ghost) return;
            const stacking = keep && Boolean(stackTarget);
            if (!keep || stacking) grid.replaceChildren(...children);
            ghost.remove();
            card.classList.remove('lifted');
            group?.forEach(el => el.classList.remove('lifted-group'));
            const swallow = event => {
                if (event.target instanceof Element && event.target.closest('.book-open, .series-open')) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            };
            addEventListener('click', swallow, { capture: true, once: true });
            setTimeout(() => removeEventListener('click', swallow, true));
            if (stacking) {
                onStackRef.current?.(card.dataset.id, stackTarget.dataset.id);
                return;
            }
            if (keep && ids().join() !== order) {
                const movedId = card.dataset.id;
                const movedSeries = card.dataset.series || '';
                onMoveRef.current?.(ids(), { movedId, movedSeries, isGroup: Boolean(group && group.length > 1) });
            }
        }

        signal.addEventListener('abort', () => release(false));
        grid.addEventListener('dragstart', event => event.preventDefault(), { signal });
        grid.addEventListener('pointerdown', event => {
            const direct = cards().find(item => item.contains(event.target));
            release(false);
            if (!direct || !enabledRef.current || event.button || !event.isPrimary || event.target.closest('button, input, form')) return;
            const handle = event.target.closest('[data-series-handle]');
            const groupName = handle?.dataset.seriesHandle || '';
            if (nested) event.stopPropagation();
            held = { card: direct, groupName, pointer: event.pointerId, byHand: event.pointerType !== 'mouse', start: { x: event.clientX, y: event.clientY } };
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
            const direct = cards().find(item => item.contains(event.target)), step = STEPS[event.key], all = cards(), over = all[all.indexOf(direct) + step];
            if (!step || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || !direct || !over || !enabledRef.current) return;
            if (direct.classList.contains('series-block') && !event.target.closest('[data-series-handle]')) return;
            event.preventDefault();
            if (nested) event.stopPropagation();
            putAt(all, direct, over);
            event.target.focus();
            onMoveRef.current?.(ids());
        }, { signal });

        return () => controller.abort();
    }, [gridRef, nested]);
}
