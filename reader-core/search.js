// Finding words in the open book: search box embedded in the Contents sidebar, and a floating find bar at top right.
import { h, icon } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';
import { MOST, findWords, fold, snippet, unfold } from './fold.js';
import { keyOf, pageOf } from './view.js';
import { light, rangeOf } from './text.js';

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

export class BookSearch {
    words = ''; typed = ''; found = []; at = -1; wrapTimer = 0; wrapNote = '';
    constructor(reader) {
        this.reader = reader;
        let waiting = 0;
        const schedule = () => {
            clearTimeout(waiting);
            this.clearBtn.hidden = !this.input.value;
            if (!this.input.value.trim()) { this.resetQuery(); return; }
            waiting = setTimeout(() => { if (this.find(this.input.value)) this.drawList(); }, 180);
        };
        this.input = h('input', {
            type: 'search', placeholder: t('reader.searchPlaceholder'), 'aria-label': t('reader.searchAria'),
            autocomplete: 'off', spellcheck: false, enterkeyhint: 'search',
            oninput: schedule,
            onkeydown: event => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    clearTimeout(waiting);
                    if (this.find(this.input.value)) this.drawList();
                    if (this.found.length) { this.reader.closeSidebars(); this.step(event.shiftKey ? -1 : 1); }
                } else if (event.key === 'Escape') {
                    event.preventDefault(); event.stopPropagation();
                    this.reader.closeSidebars();
                }
            }
        });
        this.clearBtn = h('button', {
            type: 'button', class: 'close-btn', hidden: true,
            title: t('reader.searchClear'), 'aria-label': t('reader.searchClear'),
            onclick: () => { this.input.value = ''; this.resetQuery(); this.input.focus(); }
        }, icon('close'));
        this.box = h('div', { class: 'book-search', role: 'search' }, icon('search'), this.input, this.clearBtn);
        this.status = h('p', { class: 'book-search-status', role: 'status', 'aria-live': 'polite', hidden: true });
        this.list = h('ol', { class: 'results book-search-results', 'aria-label': t('reader.searchResultsAria'), hidden: true });

        const barBtn = (name, labelKey, onclick) => h('button', {
            type: 'button', class: 'icon-btn', 'aria-label': t(labelKey), title: t(labelKey), onclick
        }, icon(name));
        this.barQuery = h('span', { class: 'book-search-bar-query' });
        this.barCount = h('span', { class: 'book-search-bar-count', role: 'status', 'aria-live': 'polite' });
        this.bar = h('div', { class: 'find book-search-bar glass-panel', hidden: true, role: 'search', 'aria-label': t('reader.searchAria') },
            icon('search'), this.barQuery, this.barCount,
            barBtn('up', 'reader.searchPrev', () => this.step(-1)),
            barBtn('under', 'reader.searchNext', () => this.step(1)),
            barBtn('list', 'reader.searchList', () => this.open()),
            barBtn('close', 'reader.searchClose', () => this.close()));
    }

    open() {
        this.reader.openToc();
        this.texts ||= this.reader.view.blocks.map(element => fold(element.textContent));
        if (this.typed) { this.input.value = this.typed; this.clearBtn.hidden = false; this.drawList(); }
        this.list.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
        this.input.focus();
        this.input.select();
    }

    resetQuery() {
        this.words = ''; this.typed = ''; this.found = []; this.at = -1; this.wrapNote = '';
        this.clearBtn.hidden = true;
        this.status.hidden = true; this.status.textContent = '';
        this.list.hidden = true; this.list.replaceChildren();
        this.onToggle?.(false);
        this.drawBar();
    }

    /** Looks for what was typed. False when that is what was already found. */
    find(typed) {
        const trimmed = typed.trim(), words = fold(trimmed);
        this.typed = trimmed;
        this.texts ||= this.reader.view.blocks.map(element => fold(element.textContent));
        if (words === this.words && this.status.hidden === false) return false;
        this.words = words; this.at = -1; this.wrapNote = '';
        this.found = words.length >= 2 || (words.length === 1 && CJK.test(words)) ? findWords(this.texts, words) : [];
        this.drawBar();
        return true;
    }

    placeLabel(element, blockIndex) {
        const { pdf } = this.reader.view, page = pdf && pageOf(element);
        const chapter = this.reader.contents.findLast(entry => entry.index <= blockIndex)?.title || '';
        return [page > 0 ? t('common.page', { page }) : '', chapter].filter(Boolean).join(' · ');
    }

    drawList() {
        const active = Boolean(this.typed);
        this.onToggle?.(active);
        this.status.hidden = !active;
        this.list.hidden = !active;
        if (!active) return;

        const { blocks, pdf } = this.reader.view;
        const hasText = blocks.some(element => element.textContent.trim().length > 0);
        if (!hasText) {
            this.status.textContent = t(pdf ? 'app.pdfNoText' : 'app.bookNoText');
            this.list.replaceChildren();
            return;
        }
        if (this.words.length < 2 && !(this.words.length === 1 && CJK.test(this.words))) {
            this.status.textContent = t('bookSearch.minChars');
            this.list.replaceChildren();
            return;
        }
        const { length } = this.found;
        this.status.textContent = !length
            ? t('bookSearch.noResults')
            : length === MOST ? t('bookSearch.foundMore', { found: MOST }) : t('bookSearch.found', { count: length });
        this.list.replaceChildren(...this.found.map(([blockIndex], i) => {
            const { element, char, length: len } = this.placeOf(i);
            const [before, found, after] = snippet(element.textContent, char, len);
            const label = this.placeLabel(element, blockIndex);
            return h('li', {}, h('button', {
                type: 'button', class: 'book-search-hit', 'aria-current': i === this.at ? 'true' : null,
                onclick: () => { this.reader.closeSidebars(); this.show(i); }
            }, label && h('span', { class: 'book-search-place' }, label), before, h('mark', {}, found), after));
        }));
    }

    placeOf(i) {
        const [index, at] = this.found[i], element = this.reader.view.blocks[index], [char, end] = unfold(element.textContent, at, at + this.words.length);
        return { element, block: keyOf(element), char, length: end - char };
    }

    /** The next find, or the one before; the first one is counted from where the reader is. */
    step(by) {
        const { length } = this.found;
        if (!length) { this.open(); return; }
        if (this.at >= 0) {
            const next = (this.at + by + length) % length;
            this.wrapNote = by > 0 && next <= this.at ? t('bookSearch.fromStart') : by < 0 && next >= this.at ? t('bookSearch.fromEnd') : '';
            clearTimeout(this.wrapTimer);
            if (this.wrapNote) this.wrapTimer = setTimeout(() => { this.wrapNote = ''; this.drawBar(); }, 2500);
            this.show(next);
            return;
        }
        const { index = 0 } = this.reader.place || {}, after = this.found.findIndex(([i]) => i >= index), next = after < 0 ? length : after;
        this.show((by > 0 ? next : next - 1 + length) % length);
    }

    show(i) {
        const first = this.at < 0, { block, char, length } = this.placeOf(i);
        this.at = i;
        this.reader.go({ block, char, length }, { remember: first, middle: true });
        this.drawBar();
        if (!this.list.hidden) {
            this.list.querySelector('[aria-current]')?.removeAttribute('aria-current');
            this.list.children[i]?.firstChild?.setAttribute('aria-current', 'true');
        }
    }

    drawBar() {
        this.bar.hidden = !this.found.length || this.at < 0;
        this.barQuery.textContent = this.typed;
        const wrap = this.wrapNote ? ` · ${this.wrapNote}` : '';
        this.barCount.textContent = ` · ${this.at + 1} / ${this.found.length}${this.found.length === MOST ? '+' : ''}${wrap}`;
        const ranges = this.bar.hidden ? [] : this.found.map((_, i) => { const { element, char, length } = this.placeOf(i); return rangeOf(element, char, char + length); });
        light('hits', ranges.filter((_, i) => i !== this.at));
        light('found', ranges.filter((_, i) => i === this.at));
    }

    get active() { return !this.bar.hidden; }
    close() { clearTimeout(this.wrapTimer); this.input.value = ''; this.resetQuery(); }
}
