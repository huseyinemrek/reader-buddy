// The text on the screen and the reader's place in it. A place is { block, char }: a paragraph and the first letter in view,
// so it is the same place at every size, in both reading modes and on every device.
import { settings } from './settings.js';
import { fold, unfold } from './fold.js';
import { fitPagedObjects, revealObjectTarget, unwrapObjects } from './objects.js';
import { fitFormulas } from './formulas.js';
import { follows, letterAt, light, rangeOf } from './text.js';

/** Enough of a quotation to know it by. */
const QUOTE_START = 60;

/** The first index at which `test` holds, when it holds for every later one too. */
function firstWhere(length, test, from = 0) {
    let low = from, high = length - 1;
    while (low < high) { const middle = (low + high) >> 1; if (test(middle)) high = middle; else low = middle + 1; }
    return low;
}
export const keyOf = element => element.dataset.block || element.id;
export const pageOf = element => Number(element?.closest('[data-page]')?.dataset.page) || 0;

export class BookView {
    ways = new Map();   // the parts printed down the page or lying on it: { axis, pitch, last }, how each goes on where it is longer than a screen
    blocks = []; starts = []; total = 1; indexes = new Map(); pdf = false;
    constructor(screen, text) { this.screen = screen; this.text = text; }

    /** Takes the paragraphs of a book, in reading order. */
    fill(blocks, { pdf }) {
        this.blocks = blocks; this.pdf = pdf;
        this.ways = new Map([...this.text.querySelectorAll('.way')].map(part => [part, { axis: part.classList.contains('over') ? 'scrollLeft' : 'scrollTop', pitch: 0, last: 0 }]));
        this.indexes = new Map(blocks.map((element, i) => [keyOf(element), i]));
        let sum = 0;
        this.starts = blocks.map(element => { const at = sum; sum += element.textContent.length; return at; });
        this.total = Math.max(1, sum);
        this.pages = new Map();   // the first paragraph of each page
        if (pdf) blocks.forEach((element, i) => { const page = pageOf(element); if (!this.pages.has(page)) this.pages.set(page, i); });
    }
    /** The text is set in columns as wide as the screen. */
    get paged() { return settings.mode === 'paged' && !this.pdf; }
    /** One page of the file is on the screen, and it scrolls: the next one comes at its end. */
    get single() { return settings.mode === 'paged' && this.pdf; }
    showLeaf(leaf) {
        if (!leaf || leaf === this.leaf) return;
        this.leaf?.classList.remove('shown-leaf'); this.leaf = leaf;
        const from = this.blocks.findIndex(element => leaf.contains(element)), last = this.blocks.findLastIndex(element => leaf.contains(element));
        this.range = [Math.max(0, from), last + 1 || this.blocks.length];   // the paragraphs of this page
        leaf.classList.add('shown-leaf');
        if (this.single) this.layOutSheet();
    }
    /** Whether the page on the screen ends here, in the direction of `by`. */
    atEdge(by, screen = this.screen) {
        const { scrollTop, scrollHeight, clientHeight } = screen;
        return by > 0 ? Math.ceil(scrollTop) + clientHeight >= scrollHeight : Math.floor(scrollTop) <= 0;
    }
    /** A page command turns a whole PDF sheet even when the reader's type makes its text longer. */
    turn(by) { if (this.single) this.turnLeaf(by, { top: true }); else this.step(by); }
    turnLeaf(by, { top = false } = {}) {
        const next = by > 0 ? this.leaf?.nextElementSibling : this.leaf?.previousElementSibling;
        if (!next) return;
        this.showLeaf(next);
        this.screen.scrollTop = top || by > 0 ? 0 : this.screen.scrollHeight;
        this.screen.dispatchEvent(new Event('scroll'));
    }
    find(place) { return this.blocks[this.indexes.get(place?.block)]; }

    /** The place at the top of the screen: two binary searches, over the paragraphs and over the letters of one. */
    here() {
        if (!this.blocks.length) return null;
        if (this.arrived?.at === this.at()) return this.arrived.place;   // not moved since: no drift to the start of a line
        const box = this.screen.getBoundingClientRect();
        if (!box.width && !box.height) return this.arrived?.place || { index: 0, block: keyOf(this.blocks[0]), char: 0 };
        const inView = (rect, part) => part ? this.partInView(part, rect, box) : this.paged ? rect.right > box.left + 2 && rect.width > 0 : rect.bottom > box.top + 14;
        const [from, to] = this.single && this.range || [0, this.blocks.length], index = firstWhere(to, i => inView(this.blocks[i].getBoundingClientRect(), this.partOf(this.blocks[i])), from), element = this.blocks[index], part = this.partOf(element), length = element.textContent.length;
        // The words of a picture stand anywhere in it, and what is between them nowhere: the first that is seen, or its beginning when all are.
        const words = [...element.querySelectorAll('.placed > span')], seen = words.findIndex(word => inView(word.getBoundingClientRect(), part));
        if (words.length) return { index, block: keyOf(element), char: seen < 0 ? length - 1 : seen && letterAt(element, words[seen].firstChild, 0) };
        return { index, block: keyOf(element), char: length ? firstWhere(length, i => inView(rangeOf(element, i).getBoundingClientRect(), part)) : 0 };
    }
    partOf(element) { const part = this.ways.size && element.closest('.way'); return this.ways.has(part) ? part : null; }
    /** From where a part begins to be read to the start and the end of a rectangle in it. */
    within(part, rect) {
        const box = part.getBoundingClientRect();
        if (part.matches('.over')) return [box.right - rect.right, box.right - rect.left];
        return part.matches('.lies-up') ? [box.bottom - rect.bottom, box.bottom - rect.top] : [rect.top - box.top, rect.bottom - box.top];
    }
    partInView(part, rect, screen) {
        const box = part.getBoundingClientRect(), { pitch } = this.ways.get(part), [, end] = this.within(part, rect);
        if (this.paged) return box.left >= screen.right - 2 || box.right > screen.left + 2 && end > 2;
        return (part.matches('.down, .lies-down') ? Math.min(box.bottom, box.top + Math.ceil(end / pitch) * pitch) : box.bottom) > screen.top + 14;
    }
    /** The part on the screen that goes on over more than one. */
    longPart() {
        const screen = this.screen.getBoundingClientRect();
        for (const [part, way] of this.paged ? this.ways : []) { const box = part.getBoundingClientRect(); if (way.last && box.right > screen.left + 2 && box.left < screen.right - 2) return { part, ...way }; }
        return null;
    }
    /** `flash` marks the place's own words ({ length }) for a moment. */
    goTo(place, { flash, middle } = {}) {
        const element = this.find(place);
        if (!element) return false;
        this.showLeaf(element.closest('.leaf'));
        const length = element.textContent.length, char = Math.min(place.char || 0, Math.max(0, length - 1)), box = this.screen.getBoundingClientRect();
        let rect = (char ? rangeOf(element, char) : element).getBoundingClientRect();
        const part = this.partOf(element);
        if (part) {
            const { axis, pitch } = this.ways.get(part), own = part.getBoundingClientRect(), [start] = this.within(part, rect), stretch = Math.floor((start + part[axis] + 2) / pitch) * pitch;
            if (this.paged) part[axis] = stretch;
            rect = { left: own.left, top: own.top + (part.matches('.down, .lies-down') && !this.paged ? stretch : 0) };
        }
        const pageWidth = box.width || this.screen.clientWidth;
        if (this.paged) this.screen.scrollLeft = Math.floor((this.screen.scrollLeft + rect.left - box.left + 2) / pageWidth) * pageWidth;
        else this.screen.scrollTop += rect.top - box.top - (middle ? box.height / 3 : 12);
        revealObjectTarget(element);
        this.arrived = { at: this.at(), place: { index: this.indexes.get(place.block), block: place.block, char } };
        if (flash) { light('found', [rangeOf(element, char, char + (place.length || length))]); clearTimeout(this.flashing); this.flashing = setTimeout(light, 4000, 'found'); }
        return true;
    }
    at() { const { scrollLeft, scrollTop, scrollWidth, scrollHeight } = this.screen; const long = this.ways.size && this.longPart(); return `${this.single ? this.range?.[0] : ''} ${scrollLeft} ${scrollTop} ${scrollWidth} ${scrollHeight} ${long ? long.part[long.axis] : 0}`; }
    /** Changes the look of the page without moving the reader. */
    keep(change) { const place = this.here(); change(); if (place) this.goTo(place); }

    step(by) {
        const { screen } = this;
        if (this.paged) {
            let long = this.longPart();
            const next = long && long.part[long.axis] + by * long.pitch;
            if (long && next > -2 && next < long.last + 2) { long.part[long.axis] = next; screen.dispatchEvent(new Event('scroll')); return; }
            const from = screen.scrollLeft, pageWidth = screen.getBoundingClientRect().width || screen.clientWidth;
            screen.scrollLeft = (Math.round(from / pageWidth) + by) * pageWidth;
            long = screen.scrollLeft !== from && this.longPart();
            if (long) long.part[long.axis] = by > 0 ? 0 : long.last;
        }
        else if (this.single && this.atEdge(by)) this.turnLeaf(by);
        else screen.scrollBy({ top: by * (screen.clientHeight - 60), behavior: 'smooth' });
    }
    layOutSheet() {
        if (this.pdf) fitFormulas(this.single ? this.leaf : this.text);
        this.layOutWays(0.8 * this.screen.clientHeight);
    }
    layOut() {
        const { screen, text } = this;
        document.documentElement.dataset.mode = this.single ? 'single' : settings.mode;
        if (!this.paged) {
            unwrapObjects(text);
            screen.scrollLeft = 0;
            if (this.single && !this.leaf) this.showLeaf(text.querySelector('.leaf'));
            else this.layOutSheet();
            return;
        }
        // The page stands in the middle, its sides in the outer colour; the buttons that turn it need some room.
        const all = screen.clientWidth, band = Math.min(settings.width, all - (all > 700 ? 112 : 0)), edge = (all - band) / 2 + Math.min(settings.padding, 0.12 * all) + (all > 700 ? 0 : 6);
        text.style.setProperty('--column', `${all - 2 * edge}px`);
        text.style.setProperty('--edge', `${edge}px`);
        screen.style.setProperty('--band', `${band}px`);
        screen.scrollTop = 0;
        const { paddingTop, paddingBottom } = getComputedStyle(text);
        this.layOutWays(text.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom));
        fitPagedObjects(text);
    }
    /**
     * Lines that run down are as long as the screen is high, and what does not fit beside each other goes on below: under it while
     * the text scrolls, on the next screen where it is turned by pages.
     */
    layOutWays(room) {
        const { paged } = this, gap = 32, parts = [...this.ways].filter(([part]) => !this.single || this.leaf?.contains(part)).map(([part, way]) => {
            const others = [...part.parentElement.children].filter(other => other !== part).reduce((sum, other) => { const { marginTop, marginBottom } = getComputedStyle(other); return sum + Math.ceil(other.getBoundingClientRect().height) + parseFloat(marginTop) + parseFloat(marginBottom); }, 0);
            return { part, way, high: Math.floor(paged ? Math.max(room - others, room / 2) : room) };   // the page's head and number stay on its screen
        });
        for (const { part, way, high } of parts) {
            const down = way.axis === 'scrollTop';
            Object.assign(part.style, { height: down || paged ? `${high}px` : '', width: '100%', maxHeight: 'none', overflow: paged ? 'hidden' : 'visible', columnWidth: down ? `${high}px` : paged ? `${part.clientWidth}px` : '', columnGap: `${gap}px`, columnFill: 'auto' });
        }
        const counts = parts.map(({ part, way, high }) => {
            way.pitch = way.axis === 'scrollTop' ? high + gap : part.clientWidth + gap;
            return Math.max(1, Math.round(((way.axis === 'scrollTop' ? part.scrollHeight : part.scrollWidth) + gap) / way.pitch));
        });
        parts.forEach(({ part, way, high }, i) => {
            way.last = paged ? (counts[i] - 1) * way.pitch : 0;
            if (!paged && way.axis === 'scrollTop') Object.assign(part.style, counts[i] > 1 ? { height: `${counts[i] * way.pitch - gap}px` } : { height: 'fit-content', maxHeight: `${high}px` });
        });
    }
    /** How much of the book is behind the reader, in percent. */
    progress(place) {
        const { screen } = this, left = this.paged ? screen.scrollWidth - screen.clientWidth - screen.scrollLeft : screen.scrollHeight - screen.clientHeight - screen.scrollTop;
        if (this.single && this.leaf?.nextElementSibling) return Math.min(100, 100 * (this.starts[place.index] + place.char) / this.total);
        const long = left < 4 && this.longPart();
        return left < 4 && !(long && long.part[long.axis] < long.last - 2) ? 100 : Math.min(100, 100 * (this.starts[place.index] + place.char) / this.total);
    }

    /** The paragraph an element of the page stands in, or the first one after it. */
    blockAt(element) {
        const own = element.closest('[data-block], [data-page]');
        if (own && this.indexes.has(keyOf(own))) return own;
        return this.blocks[firstWhere(this.blocks.length, i => element.contains(this.blocks[i]) || follows(element, this.blocks[i]))];
    }
    /** The word at a point of the page: { index, char }. */
    placeAt({ x, y }) {
        const caret = document.caretPositionFromPoint?.(x, y), node = caret?.offsetNode;
        if (node?.nodeType !== 3 || !this.text.contains(node)) return null;
        const element = this.blockAt(node.parentElement), before = element.contains(node) ? element.textContent.slice(0, letterAt(element, node, caret.offset)) : '';
        return { index: this.indexes.get(keyOf(element)), char: before.length - /\S*$/u.exec(before)[0].length };
    }
    /** How much of its page lies above a place, 0 to 1: as it is on the screen while the text scrolls, by its words where it is turned. */
    partOfPage({ index, char }) {
        const leaf = !this.paged && this.blocks[index].closest('.leaf')?.getBoundingClientRect();
        if (this.single) { const { scrollTop, scrollHeight, clientHeight } = this.screen; return scrollHeight - clientHeight > 1 ? scrollTop / (scrollHeight - clientHeight) : 0; }
        if (leaf?.height) return Math.min(1, Math.max(0, (this.screen.getBoundingClientRect().top - leaf.top) / leaf.height));
        const page = pageOf(this.blocks[index]), from = this.starts[this.pages.get(page)], next = this.pages.get(page + 1), to = next === undefined ? this.total : this.starts[next];
        return Math.min(1, Math.max(0, (this.starts[index] + char - from) / Math.max(1, to - from)));
    }
    /** The sentence a point of the page stands in, or the first one in view. */
    sentenceAt(point) {
        const caret = point && document.caretPositionFromPoint?.(point.x, point.y), node = caret?.offsetNode;
        if (point && !(node && this.text.contains(node))) return null;
        const element = node ? this.blockAt(node.parentElement || node) : this.blocks[this.here().index], char = node ? element.contains(node) ? letterAt(element, node, caret.offset) : 0 : this.here().char;
        const parts = [...new Intl.Segmenter(element.closest('[lang]')?.lang || 'tr', { granularity: 'sentence' }).segment(element.textContent)].filter(part => part.segment.trim());
        const part = parts.findLast(({ index }) => index <= char) || parts[0];
        return { block: keyOf(element), char: part?.index || 0, length: part?.segment.trimEnd().length || 1 };
    }
    pageStart(page) { return this.blocks.find(element => pageOf(element) >= page); }

    /**
     * A place kept by the old reader is { section, char }: a chapter or a page, and a letter in it. That reader counted the
     * letters a little differently, so a note's own words (`quote`) tell better where it stands.
     */
    resolve(place, quote = '') {
        if (!place) return place;
        const words = fold(quote).trim().slice(0, QUOTE_START);
        if (place.block && (!words || fold(this.find(place)?.textContent || '').includes(words))) return place;
        const own = place.block ? this.blocks : this.blocks.filter(element => this.pdf ? pageOf(element) === place.section + 1 : element.closest('.chapter').id === String(place.section));
        const quoted = words && own.find(element => fold(element.textContent).includes(words));
        if (quoted) { const at = fold(quoted.textContent).indexOf(words), [char] = unfold(quoted.textContent, at, at + words.length); return { block: keyOf(quoted), char, length: Math.min(quote.trim().length, quoted.textContent.length - char) }; }
        if (place.block) return place;
        if (this.pdf) return { block: keyOf(own[0] || this.pageStart(place.section + 1) || this.blocks[0]), char: 0 };
        let left = place.char || 0;
        for (const element of own) {
            const length = element.textContent.length;
            if (left < length) return { block: keyOf(element), char: left };
            left -= length;
        }
        return own.length ? { block: keyOf(own.at(-1)), char: 0 } : null;
    }
}
