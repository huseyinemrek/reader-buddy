// The pages of a PDF as they were printed, one under the other, at any size. A page comes when it is near the screen; one
// larger than its picture gets a sharp piece for the part that is looked at, so memory does not grow with the size.
import { h } from './ui.js';
import { addWords } from './page-words.js';
import { t } from '../frontend/src/i18n/index.js';

const LEAST = 0.25, MOST = 5, STEP = 1.1, WIDEST = 1800, FILL = 1260, POINTS = 96 / 72;   // a PDF counts 72 points to the inch, a screen 96
const spread = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

export class OriginalPages {
    sheets = []; sizes = []; zoom = 'fill'; pieces = new Map(); waiting = 0; manual = false; single = 0; layers = new Map(); spoken = null; pendingWord = null;   // the only page that is shown, where the text is turned page by page
    /** `onpage(page)` runs when the reader has scrolled to another page, `onlink(event)` when a link of a page is clicked. */
    constructor(id, { onpage, onlink, signal }) {
        this.id = id; this.onpage = onpage;
        this.element = h('div', {
            class: 'originals', onclick: onlink, tabindex: '0', role: 'region', 'aria-label': t('pdfView.original'),
            onscroll: () => {
                this.frame ||= requestAnimationFrame(() => {
                    this.frame = 0;
                    this.sharpen();
                    if (this.element.scrollTop !== this.put) this.onpage(this.page());
                });
            }
        });

        this.badge = h('span', { class: 'pdf-source-badge', 'data-tts-ignore': 'true' }, t('pdfView.ownText'));
        const zoomBtn = (text, labelKey, onclick) => h('button', {
            type: 'button', class: 'mode-btn pdf-zoom-btn', 'data-tts-ignore': 'true',
            'aria-label': t(labelKey), title: t(labelKey), onclick
        }, text);
        this.minus = zoomBtn('−', 'pdfView.zoomOut', () => this.setZoom(this.scale() / STEP));
        this.percent = h('output', { class: 'pdf-zoom-status', 'data-tts-ignore': 'true' });
        this.plus = zoomBtn('+', 'pdfView.zoomIn', () => this.setZoom(this.scale() * STEP));
        this.fit = zoomBtn(t('pdfView.fit'), 'pdfView.fitTitle', () => this.setZoom('fit'));
        this.fillBtn = zoomBtn(t('pdfView.fill'), 'pdfView.fillColumnTitle', () => this.setZoom('fill'));
        this.controls = h('div', { class: 'pdf-image-footer', role: 'group', 'aria-label': t('pdfView.original'), 'data-tts-ignore': 'true' },
            this.badge,
            h('div', { class: 'pdf-zoom-controls' }, this.minus, this.percent, this.plus, this.fit, this.fillBtn));
        this.pane = h('div', { class: 'originals-pane' }, this.controls, this.element);

        // A page gets its words when it comes near the screen.
        this.near = new IntersectionObserver(entries => {
            for (const { target, isIntersecting } of entries) if (isIntersecting) {
                const page = this.sheets.indexOf(target) + 1;
                if (page > 0) this.ensureWords(page);
            }
        }, { root: this.element, rootMargin: '50% 0px' });
        signal.addEventListener('abort', () => this.near.disconnect(), { once: true });

        // User-driven scrolling pauses automatic sync from the text column until the text scrolls again.
        const markManual = () => { this.manual = true; };
        this.element.addEventListener('wheel', event => {
            if (event.ctrlKey || event.metaKey) {
                event.preventDefault();
                this.setZoom(this.scale() * Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * 0.003), event);
            } else {
                markManual();
            }
        }, { passive: false, signal });
        this.element.addEventListener('pointerdown', markManual, { passive: true, signal });
        this.element.addEventListener('keydown', event => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            const action = { '+': STEP, '=': STEP, '-': 1 / STEP, _: 1 / STEP, 0: 'fit' }[event.key];
            if (action !== undefined) {
                event.preventDefault();
                this.setZoom(typeof action === 'number' ? this.scale() * action : action);
            } else if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
                markManual();
            }
        }, { signal });

        let pinch = null;
        this.element.addEventListener('touchstart', event => {
            markManual();
            pinch = event.touches.length === 2 ? { apart: spread(event.touches), scale: this.scale() } : null;
        }, { passive: true, signal });
        this.element.addEventListener('touchmove', event => {
            if (!pinch || event.touches.length !== 2) return;
            event.preventDefault();
            const [a, b] = event.touches;
            this.setZoom(pinch.scale * spread(event.touches) / pinch.apart, { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 });
        }, { passive: false, signal });
    }
    setSource(hasText) { this.badge.textContent = t(hasText ? 'pdfView.ownText' : 'pdfView.original'); }
    address(page, width, more = '') { return `/api/books/${this.id}/pages/${page}?width=${width}${more}`; }
    fill(sizes) {
        this.sizes = sizes;
        const width = Math.min(WIDEST, Math.ceil(Math.min(FILL, innerWidth) * devicePixelRatio / 200) * 200);
        this.sheets = sizes.map(([w, height], i) => h('div', { class: 'printed', style: `aspect-ratio: ${w} / ${height}` },
            h('img', { loading: 'lazy', decoding: 'async', alt: t('common.page', { page: i + 1 }), src: this.address(i + 1, width) })));
        this.drawn = width;
        this.layers.clear();
        this.clearWord();
        this.element.replaceChildren(...this.sheets);
        this.near.disconnect();
        for (const sheet of this.sheets) this.near.observe(sheet);
    }
    ensureWords(page) {
        const sheet = this.sheets[page - 1];
        if (!sheet) return null;
        let entry = this.layers.get(page);
        if (!entry) {
            entry = { layer: null, promise: null };
            entry.promise = addWords(sheet, this.id, page).then(layer => {
                if (this.layers.get(page) === entry) entry.layer = layer;
                return layer;
            }, error => {
                if (this.layers.get(page) === entry) this.layers.delete(page);
                console.warn(error.message);
                return null;
            });
            this.layers.set(page, entry);
        }
        return entry;
    }
    wordRanges(page, element, char, length, onReady) {
        const entry = this.ensureWords(page);
        if (!entry) return [];
        const hint = this.spoken?.page === page ? this.spoken.cursor : 0;
        const apply = layer => {
            if (!layer) return [];
            const { ranges, cursor } = layer.locate(element.textContent, char, length, hint);
            this.spoken = { page, ranges, cursor };
            return ranges;
        };
        this.pendingWord = null;
        if (entry.layer) return apply(entry.layer);
        const pending = this.pendingWord = { page, element, char, length };
        entry.promise.then(layer => {
            if (this.pendingWord !== pending) return;
            this.pendingWord = null;
            const ranges = apply(layer);
            if (ranges.length) onReady?.(ranges);
        });
        return [];
    }
    clearWord() { this.spoken = null; this.pendingWord = null; }
    wordRect(page) {
        if (this.spoken?.page !== page || !this.spoken.ranges.length) return null;
        const rect = this.spoken.ranges[0].getBoundingClientRect();
        return rect.width || rect.height ? rect : null;
    }
    seesWord(page) {
        const rect = this.wordRect(page);
        if (!rect) return this.page() === page;
        const box = this.element.getBoundingClientRect();
        return rect.top >= box.top && rect.bottom <= box.bottom && rect.left >= box.left - 1 && rect.right <= box.right + 1;
    }
    followWord(page) {
        if (this.single) this.showOnly(page);
        const rect = this.wordRect(page);
        if (!rect) { this.goTo(page); return; }
        const box = this.element.getBoundingClientRect();
        this.scrollTo(this.element.scrollTop + rect.top - (box.top + box.height / 3));
    }
    /** The size of a page now: 1 is as large as on paper. */
    scale(page = this.page()) {
        const [width, height] = this.sizes[page - 1] || [612, 792], room = Math.max(100, this.element.clientWidth - 16);
        if (typeof this.zoom === 'number') return this.zoom;
        const across = Math.min(FILL, room) / width / POINTS;
        return this.zoom === 'fill' ? across : Math.min(room / width / POINTS, (this.element.clientHeight - 16) / height / POINTS);
    }
    /** 'fill', 'fit' or a number; the point under the mouse or between the fingers (`at`) stays where it is. */
    setZoom(zoom, at) {
        const { element } = this, box = element.getBoundingClientRect(), x = at ? at.clientX - box.left : element.clientWidth / 2, y = at ? at.clientY - box.top : element.clientHeight / 2;
        const sheet = this.sheets.findLast(other => other.offsetTop <= element.scrollTop + y) || this.sheets[0];
        if (!sheet) return;
        const across = (element.scrollLeft + x - sheet.offsetLeft) / sheet.offsetWidth, down = (element.scrollTop + y - sheet.offsetTop) / sheet.offsetHeight;
        this.zoom = typeof zoom === 'number' ? Math.min(MOST, Math.max(LEAST, zoom)) : zoom;
        this.layOut();
        element.scrollLeft = sheet.offsetLeft + across * sheet.offsetWidth - x;
        this.scrollTo(sheet.offsetTop + down * sheet.offsetHeight - y);
    }
    layOut() {
        this.sheets.forEach((sheet, i) => { sheet.style.width = `${Math.round(this.sizes[i][0] * POINTS * this.scale(i + 1))}px`; });
        const scale = this.scale();
        const suffix = this.zoom === 'fit' ? ` · ${t('pdfView.fit')}` : this.zoom === 'fill' ? ` · ${t('pdfView.fill')}` : '';
        this.percent.textContent = `${Math.round(scale * 100)}%${suffix}`;
        this.plus.disabled = scale >= MOST;
        this.minus.disabled = scale <= LEAST;
        this.fit.classList.toggle('active', this.zoom === 'fit');
        this.fillBtn.classList.toggle('active', this.zoom === 'fill');
        this.sharpen();
    }
    /** After a moment of rest, the part on the screen is asked for at its real size. */
    sharpen() {
        clearTimeout(this.waiting);
        this.waiting = setTimeout(() => {
            const { element } = this, box = element.getBoundingClientRect(), wanted = new Set();
            if (!element.clientWidth) return;
            if (this.single) wanted.add(this.single - 1);
            else for (let i = this.page() - 1; i >= 0 && this.sheets[i].getBoundingClientRect().bottom > box.top; i -= 1) wanted.add(i);
            for (let i = this.page(); !this.single && i < this.sheets.length && this.sheets[i].getBoundingClientRect().top < box.bottom; i += 1) wanted.add(i);
            for (const [i, piece] of this.pieces) if (!wanted.has(i)) { piece.remove(); this.pieces.delete(i); }
            for (const i of wanted) this.sharpenPage(i, box);
        }, 160);
    }
    sharpenPage(i, box) {
        const sheet = this.sheets[i], own = sheet.getBoundingClientRect(), width = Math.round(own.width * devicePixelRatio);
        if (width <= this.drawn * 1.05) { this.pieces.get(i)?.remove(); this.pieces.delete(i); return; }
        const left = Math.max(0, box.left - own.left), top = Math.max(0, box.top - own.top), right = Math.min(own.width, box.left + this.element.clientWidth - own.left), bottom = Math.min(own.height, box.top + this.element.clientHeight - own.top);
        const [x, y, w, height] = [left, top, right - left, bottom - top].map(value => Math.round(value * devicePixelRatio));
        if (w < 2 || height < 2) return;
        const piece = h('img', { class: 'piece', alt: '', style: `left: ${100 * left / own.width}%; top: ${100 * top / own.height}%; width: ${100 * (right - left) / own.width}%; height: ${100 * (bottom - top) / own.height}%`, src: this.address(i + 1, width, `&part=${x},${y},${w},${height}`) });
        const before = this.pieces.get(i);
        this.pieces.set(i, piece);
        piece.decode().then(() => { if (this.pieces.get(i) === piece) { sheet.firstChild.after(piece); before?.remove(); } }, () => { /* The page's own picture stays. */ });
    }
    /** The page the middle of the screen is on. */
    page() { if (this.single) return this.single; const middle = this.element.scrollTop + this.element.clientHeight / 2; return Math.max(1, this.sheets.findLastIndex(sheet => sheet.offsetTop <= middle) + 1); }
    scrollTo(top) { this.element.scrollTop = Math.max(0, top); this.put = this.element.scrollTop; }   // `put`: this scroll is not the reader's
    /** Shows one page by itself (`page`), or all of them under each other (0). */
    showOnly(page) {
        if (page === this.single) return;
        this.single = page;
        this.sheets.forEach((sheet, i) => { sheet.hidden = Boolean(page) && i !== page - 1; });
        this.layOut();
    }
    /** Shows a page of which `part` (0 to 1) lies above the screen: all of it at 1, so that the next one follows without a jump; by itself, only what does not fit. */
    goTo(page, part = 0) {
        if (this.single) this.showOnly(page);
        const sheet = this.sheets[page - 1], next = this.sheets[page];
        if (!sheet) return;
        const way = this.single ? Math.max(0, sheet.offsetHeight - this.element.clientHeight + 16) : next ? next.offsetTop - sheet.offsetTop : sheet.offsetHeight;
        this.scrollTo(sheet.offsetTop - 8 + part * way);
    }
}
