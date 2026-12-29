// One open book: its chrome, its text, its source page, and what keeps them together.
import { h, api, icon, toast } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';
import { settings, change, panel } from './settings.js';
import { OriginalPages } from './original.js';
import { Aloud } from './aloud.js';
import { speechHighlight, watchEdgeAloud } from './edge-aloud.js';
import { BookView, keyOf, pageOf } from './view.js';
import { PositionKeeper } from './position.js';
import { createTocSidebar, createSettingsSidebar, showNotes, showBookmark, showPageJump, askConfirm } from './panels.js';
import { BookSearch } from './search.js';
import { listen, followChoice, tuckAway } from './hands.js';
import { installCopy } from './copy.js';
import { clearMarkers, installFootnotes, readChapters } from './epub.js';
import { guessLanguage } from './spoken.js';
import { chat, openPlace, go as navigateTo, uploadFiles } from './bridge.js';
import { letterAt, light, rangeOf } from './text.js';

export class Reader {
    contents = []; notes = []; mark = null; pages = 0; ready = false; trail = []; textless = false;
    draggingSplitter = false; returnTimer = 0; leaving = new AbortController();

    constructor(app, id) {
        this.id = id;
        document.body.classList.add('reading');
        const { signal } = this.leaving;
        this.text = h('article', { class: 'document text' });
        this.view = new BookView(h('div', { class: 'view', tabindex: '-1' }, this.text), this.text);
        this.keeper = new PositionKeeper(id, { onElsewhere: (position, { moved }) => this.elsewhere(position, moved) });
        this.search = new BookSearch(this);
        this.originals = new OriginalPages(id, { onpage: page => this.showsPage(page), onlink: event => this.followLink(event), signal });
        this.splitter = h('div', {
            class: 'splitter', role: 'separator', tabindex: '0', 'aria-label': t('pdfView.splitter'),
            'aria-orientation': 'vertical', 'aria-valuemin': '20', 'aria-valuemax': '80',
            onpointerdown: event => this.dragSplitter(event), onkeydown: event => this.keySplitter(event)
        });
        this.style = h('style'); this.line = h('i'); this.where = h('span', { class: 'where sr-only' });
        this.title = h('div', { class: 'title' }, t('reader.defaultBookTitle'));
        this.waiting = h('div', { class: 'waiting', role: 'status' }, h('div', { class: 'loader-spinner' }), h('span', {}, t('app.opening')));

        const uploadPicker = h('input', {
            type: 'file', accept: '.pdf,.epub', multiple: true, hidden: true,
            onchange: () => { uploadFiles([...uploadPicker.files]); uploadPicker.value = ''; }
        });

        const navBtn = (name, ariaKey, onclick, titleKey = ariaKey, extra = {}) =>
            h('button', { type: 'button', class: 'icon-btn', 'aria-label': t(ariaKey), title: t(titleKey), onclick, ...extra }, icon(name));
        this.markButton = navBtn('mark', 'reader.bookmarkAria', () => { this.showHead(false); showBookmark(this); }, 'reader.bookmarkBtn', { 'aria-pressed': 'false' });
        const tools = h('div', { class: 'tools nav-actions' },
            navBtn('chat', 'reader.bookChat', () => { this.closeSidebars(); chat.opened ? chat.close() : chat.open(); }),
            navBtn('note', 'notes.title', () => { this.showHead(false); this.openNotes(); }),
            this.markButton,
            navBtn('hash', 'reader.pageJumpAria', () => { this.showHead(false); showPageJump(this); }, 'reader.pageJumpTitle'),
            navBtn('add', 'reader.addWhileReading', () => uploadPicker.click()));
        this.head = h('header', { class: 'head' },
            h('a', { class: 'icon-btn back-link', href: '/', 'aria-label': t('reader.backToLibrary'), title: t('reader.backToLibrary') }, icon('arrowLeft')),
            this.title, tools);
        this.navHit = h('div', { class: 'nav-hit' });

        this.tocToggle = h('button', { type: 'button', class: 'round toc-toggle', title: t('reader.toc'), 'aria-label': t('reader.toc'), onclick: () => this.openToc() }, icon('list'));
        this.aloud = new Aloud(this, { signal });
        this.settingsToggle = h('button', { type: 'button', class: 'round settings-toggle', title: t('settings.title'), 'aria-label': t('settings.title'), onclick: () => this.openSettings() }, icon('gear'));

        this.returnLabel = h('span');
        this.returnToast = h('button', { type: 'button', class: 'link-return-button link-return-toast', hidden: true, onclick: () => this.goBack() }, icon('undo'), this.returnLabel);
        this.returnSettingLabel = h('span');
        this.returnSetting = h('div', { class: 'link-return-setting', hidden: true },
            h('button', { type: 'button', class: 'link-return-button', onclick: () => { this.closeSidebars(); this.goBack(); } }, icon('undo'), this.returnSettingLabel));

        this.pagedText = h('span');
        this.pagedIndicator = h('button', {
            type: 'button', class: 'glass-panel paged-indicator', title: t('reader.pageJumpTitle'), 'aria-label': t('reader.pageJumpAria'),
            onclick: () => { if (matchMedia('(max-width: 768px)').matches) this.showHead(!this.head.classList.contains('shown')); else showPageJump(this); }
        }, this.pagedText, icon('external'));

        const turnZone = (side, name, labelKey, by) => h('div', { class: `page-turn-zone ${side}` },
            h('button', { type: 'button', class: 'round paged-nav-btn', title: t(labelKey), 'aria-label': t(labelKey), onclick: () => this.view.turn(by) }, icon(name)));
        const turn = h('nav', { class: 'turn', 'aria-label': t('reader.turnPage') },
            turnZone('prev', 'back', 'reader.prevPage', -1), turnZone('next', 'next', 'reader.nextPage', 1));

        this.pickerBar = h('div', { class: 'bookmark-picker glass-panel', role: 'status', hidden: true },
            icon('mark'), h('span', {}, t('reader.bookmarkPickerHint')),
            h('button', { type: 'button', class: 'mode-btn', onclick: () => this.endPick() }, t('common.cancel')));

        const choose = this.choose = h('div', { class: 'pop', hidden: true },
            h('button', { type: 'button', onpointerdown: event => event.preventDefault(), onclick: () => this.addNote() }, icon('note'), t('notes.add')),
            h('button', { type: 'button', onpointerdown: event => event.preventDefault(), onclick: () => { const quote = getSelection().toString().trim(); getSelection().removeAllRanges(); chat.open({ quote }); } }, icon('chat'), t('reader.askAi')));

        this.tocSidebar = createTocSidebar(this);
        this.settingsSidebar = createSettingsSidebar(this);

        app.replaceChildren(this.style, h('div', { class: 'reader' },
            h('div', { class: 'progress-track' }, this.line), this.where,
            this.navHit, this.head,
            this.tocToggle, this.returnToast, this.aloud.panel, this.aloud.toggle, this.settingsToggle,
            this.pagedIndicator, this.pickerBar, this.search.bar,
            this.desk = h('div', { class: 'desk' }, this.originals.pane, this.splitter, h('div', { class: 'page' }, this.view.screen, turn)),
            this.tocSidebar.element, this.settingsSidebar.element,
            choose, uploadPicker, this.waiting));

        this.showHead = tuckAway(this.head, this.navHit, this.view.screen, { signal, isBusy: () => this.draggingSplitter || Boolean(this.picking) });
        this.bindEvents(choose, signal);
        this.open().catch(error => {
            if (!signal.aborted) this.waiting.replaceChildren(h('p', {}, error.message), h('a', { class: 'mode-btn', href: '/' }, t('reader.backToLibrary')));
        });
    }

    bindEvents(choose, signal) {
        const zoom = to => () => this.shown === 'text' ? false : this.originals.setZoom(typeof to === 'number' ? this.originals.scale() * to : to);
        const find = () => this.search.open(), next = event => this.search.step(event.shiftKey ? -1 : 1);
        listen(this.view, {
            signal, isBusy: () => this.draggingSplitter,
            source: this.originals.element,
            keys: {
                '/': find, 'ctrl+f': find, f3: next, 'ctrl+g': next,
                'ctrl++': zoom(1.1), 'ctrl+=': zoom(1.1), 'ctrl+-': zoom(1 / 1.1), 'ctrl+_': zoom(1 / 1.1), 'ctrl+0': zoom('fit'),
                g: () => { if (!this.hasOpenSidebar()) showPageJump(this); },
                b: () => { if (!this.picking && !this.hasOpenSidebar()) showBookmark(this); },
                escape: () => {
                    if (this.picking) { this.endPick(); return; }
                    const hadOpen = this.hasOpenSidebar() || this.head.classList.contains('shown') || this.aloud.panel.classList.contains('open');
                    this.closeSidebars(); this.showHead(false); this.aloud.setPanelOpen(false);
                    if (!hadOpen && this.search.active) this.search.close();
                }
            }
        });
        installCopy(this.text, { signal }); installFootnotes(this.text, { signal });
        followChoice(this.view, choose, { signal, isBusy: () => this.draggingSplitter || Boolean(this.picking) });
        this.view.screen.addEventListener('scroll', () => {
            this.originals.manual = false;
            this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.update(); });
        }, { passive: true, signal });
        this.text.addEventListener('click', event => this.followLink(event), { signal });
        document.addEventListener('click', event => {
            const path = event.composedPath();
            if (path.some(node => node.localName === 'dialog')) return;
            if (this.settingsSidebar.isOpen() && !path.includes(this.settingsSidebar.element) && !path.includes(this.settingsToggle)) this.settingsSidebar.close();
            if (this.tocSidebar.isOpen() && !path.includes(this.tocSidebar.element) && !path.includes(this.tocToggle) && !path.includes(this.search.bar)) this.tocSidebar.close();
        }, { signal });
        addEventListener('pagehide', () => this.keeper.save({ keepalive: true }), { signal });
        // Skip checking another device's position while Edge Read Aloud is actively speaking this book.
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) this.keeper.save({ keepalive: true });
            else if (!speechHighlight(this.text)) this.keeper.check();
        }, { signal });
        addEventListener('online', () => this.keeper.save(), { signal });
    }

    hasOpenSidebar() { return this.tocSidebar.isOpen() || this.settingsSidebar.isOpen(); }
    closeSidebars() { this.tocSidebar.close(); this.settingsSidebar.close(); }
    openToc() { if (chat.opened) chat.close(); this.settingsSidebar.close(); this.showHead(false); this.tocSidebar.open(); }
    openSettings() { if (chat.opened) chat.close(); this.tocSidebar.close(); this.showHead(false); this.settingsSidebar.open(); }

    async open() {
        const { id, view } = this, book = `/books/${id}`, { signal } = this.leaving;
        const [facts, content, position, notes, mark] = await Promise.all([book, `${book}/content`, `${book}/position`, `${book}/notes`, `${book}/bookmark`].map(path => api(path, { signal })));
        if (signal.aborted) return;
        Object.assign(this, { facts, notes, mark });
        this.title.textContent = facts.title; document.title = `${facts.title} · ${t('brand')}`;
        await (content.format === 'pdf' ? this.showDocument(content) : this.showEpub(content));
        if (signal.aborted) return;
        this.tocSidebar.fill();
        this.settingsSidebar.mount(panel(values => this.restyle(values), {
            pdf: this.pages > 0, bookId: id, bookTitle: facts.title, pages: this.pages,
            isPrinted: () => this.printed,
            getPage: () => this.currentPdfPage(), linkReturn: this.returnSetting, askConfirm, signal,
            onOcrReady: () => { if (!signal.aborted) openPlace({ book: id, section: this.currentPdfPage() - 1, quote: '', anew: true }); },
            onDelete: () => this.deleteBook()
        }));
        this.layOut();
        await document.fonts?.ready;
        if (signal.aborted) return;
        const asked = JSON.parse(sessionStorage.getItem('place') || 'null');
        sessionStorage.removeItem('place');
        this.waiting.remove();
        view.goTo(asked ? view.resolve(asked.place, asked.quote) : view.resolve(position.place), { flash: Boolean(asked) });
        const initial = view.here() || (view.blocks.length ? { index: 0, block: keyOf(view.blocks[0]), char: 0 } : null);
        if (this.printed) this.place = initial;
        const { block, char } = initial || {};
        this.keeper.start(position, { block, char });
        this.ready = true;
        watchEdgeAloud(this, { signal });
        this.update(); this.drawNotes(); this.drawMark();
        view.screen.focus({ preventScroll: true });
        if (this.textless) toast(t('app.textlessPdf'), [t('app.extractText'), () => this.settingsSidebar.openOcr()]);
        this.sizes = new ResizeObserver(() => this.resized());
        this.sizes.observe(view.screen);
    }

    showDocument({ html, pages, sizes, contents, style = '' }) {
        this.style.textContent = style;
        this.text.innerHTML = html;
        this.pages = pages; this.originals.fill(sizes);
        for (const image of this.text.querySelectorAll('img')) image.loading = 'lazy';
        this.view.fill([...this.text.querySelectorAll('[id][data-page]')], { pdf: true }); this.nameLanguage();
        this.textless = this.view.total < 20 * pages;
        this.originals.setSource(!this.textless);
        this.contents = contents.map(({ title, level, block }) => ({ title, level, index: this.view.indexes.get(block) })).filter(entry => entry.index !== undefined);
    }
    async showEpub(content) {
        const { sections, blocks, style } = await readChapters(this.id, content, { signal: this.leaving.signal });
        if (this.leaving.signal.aborted) return;
        this.style.textContent = style; this.text.className = 'epub text'; this.text.replaceChildren(...sections);   // document.css is for pages read from a PDF: a publisher's book has its own
        clearMarkers(this.text);
        this.view.fill(blocks, { pdf: false }); this.nameLanguage(content.language);
        this.contents = content.contents.map(({ title, level, chapter, id }) => ({ title, level, index: this.view.indexes.get(keyOf(this.view.blockAt(id && document.getElementById(`${chapter}~${id}`) || sections[chapter]))) }));
    }

    /** The browser breaks words at a line's end by the language of the text; without one it takes the interface's. */
    nameLanguage(declared) {
        const { blocks } = this.view, middle = blocks.length >> 1;
        this.text.lang = guessLanguage(blocks.slice(middle, middle + 60).map(block => block.textContent).join(' '), declared);
    }

    get shown() { return !this.pages ? 'text' : this.textless ? 'original' : settings.pdf; }
    get printed() { return this.shown === 'original'; }
    currentPdfPage() { return this.printed ? this.originals.page() : this.place ? pageOf(this.view.blocks[this.place.index]) || 1 : 1; }
    section() { return this.contents.findLastIndex(entry => entry.index <= (this.place?.index ?? 0)); }

    pageInfo() {
        if (this.pages > 0) return { current: this.currentPdfPage(), total: this.pages };
        const { screen } = this.view;
        if (this.view.paged) {
            const width = Math.max(1, screen.clientWidth), total = Math.max(1, Math.round(screen.scrollWidth / width));
            return { current: Math.min(total, Math.round(screen.scrollLeft / width) + 1), total };
        }
        const height = Math.max(1, screen.clientHeight), total = Math.max(1, Math.ceil(screen.scrollHeight / height));
        return { current: Math.min(total, Math.floor(screen.scrollTop / height) + 1), total };
    }

    goToPage(page) {
        if (this.pages > 0) { const element = this.view.pageStart(page); if (element) this.go({ block: keyOf(element), char: 0 }, { remember: true }); return; }
        const from = this.place, { screen } = this.view;
        if (this.view.paged) screen.scrollLeft = (page - 1) * screen.clientWidth;
        else screen.scrollTop = (page - 1) * screen.clientHeight;
        if (from) this.pushTrail(from, false);
        this.update();
    }

    layOut() {
        const show = this.shown, upright = innerWidth <= 768;
        this.desk.dataset.show = show;
        this.desk.style.setProperty('--share', settings.share);
        this.desk.style.setProperty('--source-share', settings.sourceShare ?? 0.3);
        this.splitter.setAttribute('aria-orientation', upright ? 'horizontal' : 'vertical');
        const percent = Math.round((upright ? (settings.sourceShare ?? 0.3) : settings.share) * 100);
        this.splitter.setAttribute('aria-valuenow', String(percent));
        this.splitter.setAttribute('aria-valuetext', t(upright ? 'pdfView.sourceHeight' : 'pdfView.textWidth', { percent }));
        this.view.layOut();
        this.originals.showOnly(this.view.single && (show === 'left' || show === 'right') ? this.currentPdfPage() : 0);
        if (show !== 'text') this.originals.layOut();
    }
    restyle(values) {
        const place = this.place;
        if (values.pdf) this.textless = false;
        if (this.printed) { change(values); this.layOut(); if (place) this.view.goTo(place); } else this.view.keep(() => { change(values); this.layOut(); });
        if (this.aloud.range && this.aloud.at) {
            const element = this.view.blocks[this.aloud.at.index];
            if (element) this.markWord(this.aloud.range, element, this.aloud.at.char, this.aloud.range.toString().length || 1);
        }
        this.update();
    }
    keySplitter(event) {
        const upright = innerWidth <= 768, step = event.shiftKey ? 0.1 : 0.02;
        if (upright) {
            const next = { ArrowUp: -step, ArrowDown: step, Home: -1, End: 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault(); event.stopPropagation();
            this.restyle({ sourceShare: Math.min(0.7, Math.max(0.15, (settings.sourceShare ?? 0.3) + next)) });
        } else {
            const delta = { ArrowLeft: -step, ArrowRight: step, Home: -1, End: 1 }[event.key];
            if (delta === undefined) return;
            event.preventDefault(); event.stopPropagation();
            const signed = settings.pdf === 'left' ? delta : -delta;
            this.restyle({ share: Math.min(0.8, Math.max(0.2, settings.share + signed)) });
        }
    }
    dragSplitter(event) {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.preventDefault(); getSelection().removeAllRanges();
        this.draggingSplitter = true;
        const { signal } = this.leaving, stop = new AbortController(), box = this.desk.getBoundingClientRect();
        const combined = AbortSignal.any([signal, stop.signal]);
        const move = ({ clientX, clientY }) => {
            if (innerWidth <= 768) {
                const at = (clientY - box.top) / Math.max(1, box.height);
                this.restyle({ sourceShare: Math.min(0.7, Math.max(0.15, at)) });
            } else {
                const minShare = Math.min(0.4, 220 / Math.max(440, box.width));
                const at = (clientX - box.left) / Math.max(1, box.width);
                const share = settings.pdf === 'left' ? at : 1 - at;
                this.restyle({ share: Math.min(1 - minShare, Math.max(minShare, share)) });
            }
        };
        const end = () => { stop.abort(); setTimeout(() => { this.draggingSplitter = false; }, 350); };
        addEventListener('pointermove', move, { signal: combined });
        for (const name of ['pointerup', 'pointercancel', 'blur']) addEventListener(name, end, { signal: combined });
    }

    showsPage(page) {
        const element = this.ready && this.printed && this.view.pageStart(page);
        if (!element || pageOf(this.view.blocks[this.place?.index]) === page) return;
        this.place = { block: keyOf(element), char: 0, index: this.view.indexes.get(keyOf(element)) };
        this.tell(this.place);
    }
    resized() {
        const { view, place } = this, { screen } = view, shape = `${screen.clientWidth} ${screen.clientHeight}`;
        if (shape === this.shape) return;
        this.shape = shape;
        // A page that was just turned to may need a scroll bar the one before had none of. The place is still on that one: the new page stays, at its head or its foot.
        const turned = !this.printed && view.single && place && !view.leaf?.contains(view.find(place)), foot = turned && screen.scrollTop > 0 && view.atEdge(1);
        this.layOut();
        if (foot) screen.scrollTop = screen.scrollHeight;
        else if (place && !turned) view.goTo(place);
    }
    update() {
        if (!this.ready) return;
        this.resized();
        if (!this.printed) this.place = this.view.here();
        if (!this.place) return;
        if (this.printed && this.originals.page() !== pageOf(this.view.blocks[this.place.index])) this.originals.goTo(pageOf(this.view.blocks[this.place.index]));
        this.tell(this.place);
    }
    tell(place) {
        const progress = this.printed ? 100 * this.view.starts[place.index] / this.view.total : this.view.progress(place);
        const page = this.pages && pageOf(this.view.blocks[place.index]);
        this.line.style.width = `${progress}%`;
        this.where.textContent = [this.contents[this.section()]?.title, page ? `${page} / ${this.pages}` : '', `%${Math.floor(progress)}`].filter(Boolean).join('  ·  ');
        chat.look();
        const info = this.pageInfo();
        this.pagedText.textContent = t('app.pageOf', { page: info.current, total: info.total });
        this.tocSidebar.updateActive(place.index);
        if (page && !this.printed && this.shown !== 'text' && !this.originals.manual) this.originals.goTo(page, this.view.partOfPage(place));
        this.keeper.set(place, progress);
    }

    pushTrail(from, fromContents) {
        this.trail.push({ place: from, page: this.pageInfo().current, fromContents });
        this.updateReturnUi(true);
    }
    updateReturnUi(showFloating = false) {
        clearTimeout(this.returnTimer);
        const top = this.trail.at(-1);
        this.returnSetting.hidden = !top;
        if (!top) { this.returnToast.hidden = true; return; }
        const suffix = top.page ? ` · ${t('common.page', { page: top.page })}` : '';
        this.returnLabel.textContent = t(top.fromContents ? 'reader.returnToPreviousPage' : 'reader.returnToReading') + suffix;
        this.returnSettingLabel.textContent = t('reader.returnBeforeLink') + suffix;
        if (showFloating) {
            this.returnToast.hidden = false;
            this.returnTimer = setTimeout(() => { this.returnToast.hidden = true; }, 5000);
        } else {
            this.returnToast.hidden = true;
        }
    }
    goBack() {
        const entry = this.trail.pop();
        if (entry) this.go(entry.place);
        this.updateReturnUi(this.trail.length > 0);
    }

    go(place, { remember, fromContents = false, ...more } = {}) {
        const from = this.place;
        if (!place || !this.view.find(place)) { toast(t('app.placeNotFound')); return; }
        if (this.printed) { this.place = { ...place, index: this.view.indexes.get(place.block) }; this.originals.goTo(pageOf(this.view.find(place))); }
        else this.view.goTo(place, more);
        if (remember && from) this.pushTrail(from, fromContents);
        this.update();
    }
    goAsked({ place, quote }) { this.go(this.view.resolve(place, quote), { flash: Boolean(quote), middle: true, remember: true }); }

    sight() {
        if (!this.place) return { book: this.id };
        const { index, char } = this.place, block = this.view.blocks[index], page = this.pages && pageOf(block), chosen = getSelection();
        let text = block.textContent.slice(char);
        for (let i = index + 1; text.length < 4000 && i < this.view.blocks.length; i += 1) text += `\n${this.view.blocks[i].textContent}`;
        return { book: this.id, view: { section: page ? page - 1 : Number(block.closest('.chapter')?.id) || 0, where: page ? `page ${page}` : this.contents[this.section()]?.title || '', text: text.slice(0, 4000), selected: this.text.contains(chosen.anchorNode) ? chosen.toString().trim() : '' } };
    }
    async refresh() {
        try { [this.notes, this.mark] = await Promise.all(['notes', 'bookmark'].map(name => api(`/books/${this.id}/${name}`))); this.drawNotes(); this.drawMark(); } catch (error) { toast(error.message); }
    }
    async deleteBook() {
        try { await api(`/books/${this.id}`, { method: 'DELETE' }); navigateTo('/'); }
        catch (error) { toast(t('app.deleteFailed', { error: error.message })); }
    }

    markWord(range, element, char, length) {
        if (!range) { this.originals.clearWord(); light('word'); return; }
        const page = this.pages && this.shown !== 'text' ? pageOf(element) : 0;
        const printed = page ? this.originals.wordRanges(page, element, char, length, ranges => {
            if (this.aloud.range === range) {
                light('word', [range, ...ranges]);
                if (this.printed && this.aloud.near && !this.originals.seesWord(page)) this.originals.followWord(page);
            }
        }) : [];
        light('word', [range, ...printed]);
    }
    sees(range, { index }) {
        if (this.printed) return this.originals.seesWord(pageOf(this.view.blocks[index]));
        const box = this.view.screen.getBoundingClientRect();
        const visible = rect => rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1 && rect.left >= box.left - 1 && rect.right <= box.right + 1;
        const rects = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0);
        // A hyphenated word split across a column/page break has a multi-column union rect, so check its individual fragments.
        return rects.length ? rects.some(visible) : visible(range.getBoundingClientRect());
    }
    follow({ index, char }) {
        if (this.printed) this.originals.followWord(pageOf(this.view.blocks[index])); else this.view.goTo({ block: keyOf(this.view.blocks[index]), char }, { middle: true });
        this.place = { block: keyOf(this.view.blocks[index]), char, index };
        this.update();
    }
    elsewhere({ place, device }, moved) {
        const from = this.place, there = this.view.resolve(place), who = device?.name || t('device.another');
        if (moved) { toast(t('app.conflict', { place: who }), [t('app.goThere'), () => this.go(there, { remember: true })]); return; }
        this.go(there);
        toast(t('app.furtherElsewhere', { place: who }), [t('app.backToTab'), () => this.go(from)]);
    }
    followLink(event) {
        const link = !event.defaultPrevented && event.target.closest('a[href^="#"]');
        if (!link) return;
        event.preventDefault();
        const key = decodeURIComponent(link.getAttribute('href').slice(1)), page = /^page-(\d+)$/u.exec(key)?.[1], target = page ? this.view.pageStart(Number(page)) : document.getElementById(key);
        if (target) this.go({ block: keyOf(this.view.blockAt(target)), char: 0 }, { remember: true });
    }

    drawNotes() {
        light('notes', this.notes.map(note => this.view.resolve(note.place, note.quote)).filter(place => place?.length && this.view.find(place)).map(place => rangeOf(this.view.find(place), place.char, place.char + place.length)));
    }
    openNotes(edit = false) { showNotes(this, { edit }); }
    async addNote() {
        const chosen = getSelection(), range = chosen.getRangeAt(0), element = this.view.blockAt(range.startContainer.parentElement), quote = chosen.toString().trim().slice(0, 4000), char = letterAt(element, range.startContainer, range.startOffset);
        try {
            this.notes.unshift(await api(`/books/${this.id}/notes`, { method: 'POST', body: { quote, text: '', place: { block: keyOf(element), char, length: Math.min(quote.length, element.textContent.length - char) } } }));
            chosen.removeAllRanges(); this.drawNotes(); this.openNotes(true);
        } catch (error) { toast(error.message); }
    }

    drawMark() {
        const element = this.view.find(this.mark);
        this.text.querySelector('.marked')?.classList.remove('marked');
        element?.classList.add('marked');
        light('mark', element && this.mark.length ? [rangeOf(element, this.mark.char, this.mark.char + this.mark.length)] : []);
        this.markButton.setAttribute('aria-pressed', String(Boolean(element)));
    }
    async setMark(place) {
        const enriched = place ? { ...place, excerpt: this.view.find(place)?.textContent.slice(place.char || 0, place.length ? place.char + place.length : undefined).trim().slice(0, 220) || '', createdAt: Date.now(), device: this.keeper.device } : null;
        try {
            await api(`/books/${this.id}/bookmark`, { method: 'PUT', body: { place: enriched } });
            this.mark = enriched; this.drawMark();
            if (enriched) {
                const idx = this.view.indexes.get(enriched.block) ?? 0;
                const progress = this.printed ? 100 * this.view.starts[idx] / this.view.total : this.view.progress({ ...enriched, index: idx });
                this.keeper.set(enriched, progress);
                void this.keeper.save();
            }
            toast(enriched ? t('app.bookmarkPlaced') : t('app.bookmarkRemoved'));
        } catch (error) { toast(t('app.bookmarkFailed', { error: error.message })); }
    }
    pickMark() {
        const chosen = getSelection(), range = chosen.rangeCount && chosen.toString().trim() && this.text.contains(chosen.anchorNode) && chosen.getRangeAt(0).getBoundingClientRect();
        const put = point => { const place = this.view.sentenceAt(point); if (place) { getSelection().removeAllRanges(); this.endPick(); this.setMark(place); } else toast(t('app.tapSentence')); };
        if (range) { chosen.removeAllRanges(); put({ x: range.left + 1, y: range.top + Math.min(8, range.height / 2) }); return; }
        if (this.printed) { this.setMark({ block: this.place.block, char: 0 }); return; }
        this.endPick();
        this.picking = new AbortController();
        this.showHead(false); this.choose.hidden = true; this.text.classList.add('picking'); this.pickerBar.hidden = false;
        this.text.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); put({ x: event.clientX, y: event.clientY }); }, { capture: true, signal: this.picking.signal });
        addEventListener('keydown', event => { if (event.key === 'Enter' && !event.target.closest('button, a, input')) { event.preventDefault(); put(); } }, { signal: this.picking.signal });
    }
    endPick() { this.picking?.abort(); this.picking = null; this.text.classList.remove('picking'); this.pickerBar.hidden = true; }

    close() {
        clearTimeout(this.returnTimer);
        clearTimeout(this.originals.waiting);
        clearTimeout(this.view.flashing);
        this.originals.clearWord();
        this.leaving.abort(); this.endPick(); this.sizes?.disconnect(); this.keeper.close();
        for (const kind of ['found', 'notes', 'hits', 'mark', 'word']) light(kind);
        document.body.classList.remove('reading');
        delete document.documentElement.dataset.mode;
    }
}
