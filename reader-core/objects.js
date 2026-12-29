// Tables, images and equations that overflow a paged column, and a zoomable/pannable modal to inspect them.
import { h, icon, button } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';

const MIN_ZOOM = 0.5, MAX_ZOOM = 5, ZOOM_STEP = 1.25;
const DIAGRAM_ALT = /diagram|chart|graph|equation|formula|\btable\b|şema|tablo/iu;
const CAPTION_RE = /(?:^|[\s_-])(?:caption|figcaption|cap\w*\d|figcap\w*)(?:$|[\s_-])/iu;
const CREDIT_RE = /(?:^|[\s_-])(?:credit\w*|copyright)(?:$|[\s_-])/iu;
const installations = new WeakMap(), expandedObjects = new WeakMap();

const LABELS = {
    table: { title: 'bookObject.table', expand: 'bookObject.expandTable', scroll: 'bookObject.scrollTable' },
    equation: { title: 'bookObject.equation', expand: 'bookObject.expandEquation', scroll: 'bookObject.scrollEquation' },
    image: { title: 'bookObject.image', expand: 'bookObject.expandImage', scroll: 'bookObject.scrollImage' }
};
const labelsFor = kind => LABELS[kind] || LABELS.image;
const expandButtonFor = kind => {
    const label = t(labelsFor(kind).expand);
    return h('button', { type: 'button', class: 'reader-object-expand', 'data-reader-ui': '', 'data-reader-object-expand': '', 'aria-label': label, title: label, 'aria-haspopup': 'dialog' }, icon('scan'));
};
const isCaption = node => node && (node.matches('figcaption, [role="doc-caption"]') || CAPTION_RE.test(node.className || ''));
const isCredit = node => node && CREDIT_RE.test(node.className || '');
const imageOf = node => node.matches('img') ? node : node.querySelector('img');
const sameParent = nodes => nodes.every(node => node.parentElement === nodes[0].parentElement);

/** Wraps contiguous sibling nodes in a single scrollable shell without breaking source order. */
function wrapObject(elements, { height, kind = 'image' }) {
    const nodes = Array.from(elements), first = nodes[0];
    if (!first?.parentElement || !Number.isFinite(height) || height <= 36 || !sameParent(nodes)) return null;
    const moving = [];
    for (let node = first; node; node = node.nextSibling) { moving.push(node); if (node === nodes.at(-1)) break; }
    if (moving.at(-1) !== nodes.at(-1) || moving.some(node => node.nodeType === 1 && !nodes.includes(node))) return null;

    const labels = labelsFor(kind);
    const toolbar = h('div', { class: 'reader-object-toolbar', 'data-reader-ui': '' }, expandButtonFor(kind));
    const viewport = h('div', { class: 'reader-object-viewport', tabindex: '0', role: 'region', 'aria-label': t(labels.scroll) });
    const shell = h('div', { class: 'reader-object-shell', 'data-reader-object-kind': kind });
    shell.style.setProperty('--reader-object-height', `${Math.floor(height)}px`);
    first.parentElement.insertBefore(shell, first);
    viewport.append(...moving);
    shell.append(toolbar, viewport);
    return shell;
}

/** Restores every wrapped object back into the chapter flow. */
export function unwrapObjects(root) {
    for (const shell of root.querySelectorAll('.reader-object-shell')) {
        expandedObjects.get(shell)?.close(false);
        const viewport = shell.querySelector(':scope > .reader-object-viewport');
        if (viewport && shell.parentNode) shell.replaceWith(...viewport.childNodes);
    }
}

/** Scrolls only the object's own viewport so jumping to a row does not turn the reader page. */
export function revealObjectTarget(target) {
    const element = target?.nodeType === 1 ? target : target?.parentElement;
    const viewport = element?.closest('.reader-object-viewport');
    if (!viewport) return false;
    const bounds = viewport.getBoundingClientRect(), rect = element.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) viewport.scrollTop += rect.top - bounds.top;
    if (rect.left < bounds.left || rect.right > bounds.right) viewport.scrollLeft += rect.left - bounds.left;
    return true;
}

/** Wraps overflowing tables, figures/images and display equations in paged mode. */
export function fitPagedObjects(root) {
    const view = root.ownerDocument.defaultView, style = view.getComputedStyle(root);
    const height = parseFloat(style.height), width = parseFloat(style.columnWidth);
    if (!(height > 40 && width > 0)) return;
    unwrapObjects(root);
    const sections = root.matches('.chapter') ? [root] : [...root.querySelectorAll('.chapter')];
    for (const section of sections) {
        const s = view.getComputedStyle(section);
        if (section.dataset.readerLayoutType === 'pre-paginated' || s.writingMode !== 'horizontal-tb' || s.direction === 'rtl') continue;
        for (const table of section.querySelectorAll('table')) {
            if (table.parentElement.closest('table, .reader-object-shell')) continue;
            if (table.getBoundingClientRect().height > height - 2 || table.scrollWidth > width + 2) wrapObject([table], { height: height - 2, kind: 'table' });
        }
        for (const equation of section.querySelectorAll('.formula')) {
            if (equation.parentElement.closest('.reader-object-shell, .formula')) continue;
            if (equation.getBoundingClientRect().height > height - 2 || equation.scrollWidth > width + 2) wrapObject([equation], { height: height - 2, kind: 'equation' });
        }
        for (const candidate of section.querySelectorAll('figure, [data-reader-image-block]')) {
            if (candidate.parentElement.closest('figure, table, .reader-object-shell, [data-reader-image-block]')) continue;
            const image = imageOf(candidate);
            if (!image || candidate.querySelector('table')) continue;
            const parts = [candidate];
            if (!candidate.matches('figure')) {
                const described = new Set((image.getAttribute('aria-describedby') || '').split(/\s+/u).filter(Boolean));
                let next = candidate.nextElementSibling;
                if (next && (isCaption(next) || described.has(next.id))) {
                    parts.push(next); next = next.nextElementSibling;
                    while (next && isCredit(next)) { parts.push(next); next = next.nextElementSibling; }
                }
            }
            const total = parts.at(-1).getBoundingClientRect().bottom - parts[0].getBoundingClientRect().top;
            const overflow = parts.some(part => part.scrollWidth > width + 2);
            const imageHeight = image.getBoundingClientRect().height;
            const target = Math.floor(Math.min(imageHeight, imageHeight + height - total - 2));
            const diagram = DIAGRAM_ALT.test(image.getAttribute('alt') || '');
            if (!overflow && total > height - 2 && target > 0 && target >= imageHeight * (diagram ? 1 : 0.75)) {
                image.style.setProperty('--reader-layout-height', `${target}px`);
                image.dataset.readerLayoutHeight = '';
                parts.forEach((part, i) => { part.dataset.readerLayoutPart = i === parts.length - 1 ? 'end' : 'keep'; });
            } else if ((total > height - 2 || overflow) && sameParent(parts)) wrapObject(parts, { height: height - 2, kind: 'image' });
        }
    }
    installObjectView(root);
}

function attachZoomAndPan(dialog, viewport, content, onClose) {
    let zoom = 1, drag = null;
    const reset = h('button', { type: 'button', class: 'object-zoom-reset', 'aria-label': t('bookObject.zoomReset'), title: t('bookObject.zoomReset'), onclick: () => setZoom(1) }, '100%');
    const outButton = button('minus', t('bookObject.zoomOut'), () => setZoom(zoom / ZOOM_STEP));
    const inButton = button('add', t('bookObject.zoomIn'), () => setZoom(zoom * ZOOM_STEP));
    const closeButton = button('close', t('common.close'), onClose);
    const setZoom = next => {
        zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next * 100) / 100));
        content.style.zoom = zoom === 1 ? '' : String(zoom);
        content.dataset.zoomed = String(zoom !== 1);
        reset.textContent = `${Math.round(zoom * 100)}%`;
        outButton.disabled = zoom <= MIN_ZOOM; inButton.disabled = zoom >= MAX_ZOOM;
    };
    const onKey = event => {
        if (['+', '='].includes(event.key)) { event.preventDefault(); setZoom(zoom * ZOOM_STEP); }
        else if (['-', '_'].includes(event.key)) { event.preventDefault(); setZoom(zoom / ZOOM_STEP); }
        else if (event.key === '0') { event.preventDefault(); setZoom(1); }
    };
    const onWheel = event => { if (event.ctrlKey || event.metaKey) { event.preventDefault(); setZoom(zoom * (event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP)); } };
    const onDown = event => {
        if (event.button !== 0 || event.target.closest?.('button, a, input, select, textarea')) return;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
        viewport.setPointerCapture?.(event.pointerId); viewport.dataset.dragging = 'true';
    };
    const onMove = event => {
        if (!drag || event.pointerId !== drag.id) return;
        viewport.scrollLeft = drag.left - (event.clientX - drag.x);
        viewport.scrollTop = drag.top - (event.clientY - drag.y);
    };
    const onUp = event => {
        if (!drag || event.pointerId !== drag.id) return;
        viewport.releasePointerCapture?.(event.pointerId); delete viewport.dataset.dragging; drag = null;
    };
    const bindings = [['wheel', onWheel, { passive: false }], ['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp]];
    dialog.addEventListener('keydown', onKey);
    for (const [type, fn, opts] of bindings) viewport.addEventListener(type, fn, opts);
    setZoom(1);
    return {
        bar: h('div', { class: 'object-dialog-controls', 'data-reader-ui': '' }, outButton, reset, inButton, closeButton),
        closeButton,
        cleanup() { setZoom(1); dialog.removeEventListener('keydown', onKey); for (const [type, fn] of bindings) viewport.removeEventListener(type, fn); }
    };
}

function mountDialog({ shell, viewport, content, kind, onClose }) {
    const labels = labelsFor(kind);
    const dialog = h('dialog', { class: 'reader-object-dialog', 'aria-label': t(labels.title) });
    const { bar, closeButton, cleanup } = attachZoomAndPan(dialog, viewport, content, onClose);
    const header = h('div', { class: 'object-dialog-header', 'data-reader-ui': '' }, h('span', { class: 'object-dialog-title' }, t(labels.title)), bar);
    shell.prepend(header);
    dialog.append(shell);
    dialog.addEventListener('cancel', event => { event.preventDefault(); onClose(); });
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    });
    return { dialog, header, closeButton, cleanup };
}

/** A fitted equation stays in the book while its full-size copy is open. */
export function equationButton(math) {
    const button = expandButtonFor('equation');
    button.addEventListener('click', event => {
        event.stopPropagation();
        const copy = math.cloneNode(true);
        copy.style.fontSize = getComputedStyle(math).fontSize;
        const content = h('div', { class: 'reader-object-content' }, copy);
        const viewport = h('div', { class: 'reader-object-viewport', tabindex: '0' }, content);
        const shell = h('div', { class: 'reader-object-shell', 'data-reader-object-kind': 'equation' }, viewport);
        const onClose = () => {
            modal.cleanup();
            modal.dialog.close();
            modal.dialog.remove();
        };
        const modal = mountDialog({ shell, viewport, content, kind: 'equation', onClose });
        button.closest('.view').after(modal.dialog);
        modal.dialog.showModal();
        modal.closeButton.focus({ preventScroll: true });
    });
    return button;
}

function installObjectView(root, { signal } = {}) {
    if (installations.has(root)) return installations.get(root);
    let active = null;
    const openShell = shell => {
        active?.close(false);
        const kind = shell.dataset.readerObjectKind || 'image';
        const viewport = shell.querySelector(':scope > .reader-object-viewport');
        const toolbar = shell.querySelector(':scope > .reader-object-toolbar');
        const expandButton = shell.querySelector('[data-reader-object-expand]');
        const scroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
        const content = h('div', { class: 'reader-object-content' });
        content.append(...viewport.childNodes); viewport.append(content);
        const placeholder = h('div', { class: 'reader-object-placeholder', 'aria-hidden': 'true', 'data-reader-ui': '' });
        placeholder.style.setProperty('--reader-object-height', shell.style.getPropertyValue('--reader-object-height'));
        let closing = false, modal;
        const close = (restoreFocus = true) => {
            if (closing) return;
            closing = true; modal.cleanup();
            if (modal.dialog.open) modal.dialog.close();
            toolbar.hidden = false; modal.header.remove();
            viewport.append(...content.childNodes); content.remove();
            placeholder.replaceWith(shell); modal.dialog.remove();
            viewport.scrollLeft = scroll.left; viewport.scrollTop = scroll.top;
            expandedObjects.delete(shell); active = null;
            if (restoreFocus && expandButton?.isConnected) expandButton.focus({ preventScroll: true });
        };
        toolbar.hidden = true;
        shell.before(placeholder);
        modal = mountDialog({ shell, viewport, content, kind, onClose: () => close() });
        placeholder.after(modal.dialog);
        active = { shell, close }; expandedObjects.set(shell, active);
        modal.dialog.addEventListener('close', () => close());
        modal.dialog.showModal();
        viewport.scrollLeft = scroll.left; viewport.scrollTop = scroll.top;
        modal.closeButton.focus({ preventScroll: true });
    };
    const onClick = event => {
        const shell = event.target.closest?.('.reader-object-shell');
        if (!shell || !root.contains(shell)) return;
        event.stopPropagation();
        if (event.target.closest('[data-reader-object-expand]')) {
            event.preventDefault();
            if (expandedObjects.has(shell)) expandedObjects.get(shell).close(); else openShell(shell);
        } else if (event.target.closest('a') && active) active.close(false);
    };
    const contain = event => { if (event.target.closest?.('.reader-object-shell, .reader-object-dialog')) event.stopPropagation(); };
    const observer = new root.ownerDocument.defaultView.MutationObserver(() => { if (active && !root.contains(active.shell)) active.close(false); });
    observer.observe(root, { childList: true, subtree: true });
    root.addEventListener('click', onClick);
    const events = ['keydown', 'wheel', 'touchstart', 'touchend', 'pointerdown', 'pointerup'];
    for (const type of events) root.addEventListener(type, contain, { passive: true });
    const dispose = () => {
        active?.close(false); observer.disconnect(); root.removeEventListener('click', onClick);
        for (const type of events) root.removeEventListener(type, contain);
        installations.delete(root);
    };
    signal?.addEventListener('abort', dispose, { once: true });
    installations.set(root, dispose);
    return dispose;
}
