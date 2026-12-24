// The wiki of a book, or of a whole series as one: choosing it, making it, how far it is shown, its entries and its concept map.
import { h, api, icon, open as openWindow, toast } from '../ui.js';
import { locale, onLanguage, t } from '../../frontend/src/i18n/index.js';
import { attachModelMenu, chat } from '../bridge.js';
import { fold } from '../fold.js';
import { modelGroups } from '../model-options.js';
import { groupSeries, volumeOf } from '../order.js';
import { askConfirm } from '../panels.js';
import { drawConcepts } from './concepts.js';
import { drawBook, drawEntry, linker } from './entry.js';
import { BOOK_PAGE, subjectKey } from './names.js';
import { entriesOf, limitOf, openPage, topicsOf, weigh } from './volumes.js';
import { timeLeft, Work } from './work.js';

const LANGUAGES = ['Türkçe', 'English', 'Deutsch', 'Français', 'Español', 'Italiano', 'Português', 'Русский', 'العربية'];
const press = (label, onclick, more = {}) => h('button', { type: 'button', onclick, ...more }, ...[label].flat());

class Wiki {
    leaving = new AbortController(); shelf = []; wikis = []; accounts = []; writer = null;
    volumes = []; limits = new Map(); all = false; entry = null; trail = []; view = 'pages'; settings = false; asking = false; filter = '';
    constructor(container) {
        const { signal } = this.leaving;
        this.list = h('div', { id: 'wiki-books' });
        this.narrow = h('select', { id: 'wiki-mobile-book', onchange: () => this.choose(this.narrow.value) });
        this.body = h('div', { class: 'wiki-body' });
        this.work = new Work({ signal, onchange: () => this.drawWork(), onend: job => this.ended(job) });
        const frame = () => {
            document.title = `${t('nav.wiki')} · ${t('brand')}`;
            const search = h('input', { type: 'search', id: 'wiki-filter', placeholder: t('wiki.filterBooks'), 'aria-label': t('wiki.filterBooksLabel'), value: this.filter, oninput: () => { this.filter = search.value; this.drawShelf(); } });
            container.replaceChildren(h('main', { id: 'wiki-view' },
                h('aside', { id: 'wiki-shelf' }, h('a', { id: 'wiki-library', href: '/wiki?library' }, icon('network'), t('wiki.libraryMap')), h('h2', {}, t('wiki.myBooks')), search, this.list),
                h('div', {}, h('label', { id: 'wiki-mobile-label' }, t('wiki.selectBook'), this.narrow), this.body)));
        };
        frame();
        this.stopLanguage = onLanguage(() => { frame(); this.drawShelf(); this.draw(); });
        this.load().catch(error => {
            if (!signal.aborted) this.body.replaceChildren(h('p', { class: 'wiki-empty-filter' }, error.message));
        });
    }
    async load() {
        const { signal } = this.leaving;
        const [books, { wikis, writer }, { accounts }] = await Promise.all([api('/books', { signal }), api('/wikis', { signal }), api('/accounts', { signal })]);
        if (signal.aborted) return;
        Object.assign(this, { books, wikis, writer, accounts });
        this.setShelf();
        const asked = new URLSearchParams(location.search), wanted = asked.get('book');
        this.entry = asked.get('title') ? subjectKey(asked.get('title')) : null; if (asked.get('view') === 'links') this.view = 'links';
        const home = this.shelf.find(({ books: own }) => own.some(({ id }) => id === wanted)) || [...this.shelf].sort((a, b) => this.lastRead(b) - this.lastRead(a))[0];
        if (!home) { this.body.replaceChildren(h('p', { id: 'wiki-empty' }, t('wiki.emptyHint'))); return; }
        await this.work.refresh();
        if (signal.aborted) return;
        await this.choose(home.id, { keep: true });
    }
    /** What stands on the shelf: series of which two volumes have a wiki as one, every other book by itself. */
    setShelf() {
        const has = ({ id }) => this.wikis.some(({ book, current }) => current && book === id);
        this.shelf = groupSeries(this.books).flatMap(({ name, books }) => name && books.filter(has).length > 1 ? [{ id: books[0].id, title: name, series: name, books }] : books.map(book => ({ id: book.id, title: book.title, books: [book] })));
        this.drawShelf();
    }
    lastRead({ books }) { return Math.max(...books.map(book => (this.wikis.some(({ book: id }) => id === book.id) ? 1e15 : 0) + (book.read || 0))); }
    async choose(id, { keep = false } = {}) {
        const item = this.shelf.find(entry => entry.id === id), mine = this.chosen = item;
        if (!keep) { this.entry = null; this.view = 'pages'; }
        this.trail = []; this.all = false; this.settings = false; this.asking = false; this.limits.clear(); this.earlier = null;
        this.drawShelf();
        const wanted = item.books.map(book => this.wikis.find(({ book: own, current }) => current && own === book.id)).filter(Boolean);
        if (wanted.length) this.body.replaceChildren(h('p', { id: 'wiki-progress', role: 'status' }, t('wikiView.opening')));
        const volumes = await this.fetch(wanted);
        if (this.leaving.signal.aborted || this.chosen !== mine || !volumes) return;
        this.volumes = volumes;
        this.draw();
    }
    async fetch(wanted) { try { return await Promise.all(wanted.map(({ id }) => api(`/wikis/${id}`, { signal: this.leaving.signal }))); } catch (error) { if (!this.leaving.signal.aborted) toast(error.message); return null; } }
    /** The same wiki again, after something in it has changed; the reader stays where they are. */
    async again() {
        const mine = this.chosen;
        this.wikis = (await api('/wikis')).wikis;
        if (this.leaving.signal.aborted) return;
        this.setShelf();
        const item = this.shelf.find(({ books }) => books.some(({ id }) => id === mine.id)), volumes = await this.fetch(item.books.map(book => this.wikis.find(({ book: own, current }) => current && own === book.id)).filter(Boolean));
        if (this.leaving.signal.aborted || this.chosen !== mine || !volumes) return;
        this.chosen = item; this.volumes = volumes; this.draw();
    }
    ended(job) { if (job.kind !== 'portrait' && this.chosen?.books.some(({ id }) => id === job.book)) this.again().catch(error => toast(error.message)); else if (job.kind === 'read') api('/wikis').then(({ wikis }) => { if (!this.leaving.signal.aborted) { this.wikis = wikis; this.setShelf(); } }).catch(() => { /* The next visit shows it. */ }); }

    limit(wiki) { return this.all || this.earlier ? 1 : this.limits.get(wiki.book) ?? limitOf(wiki); }
    get writers() { return this.accounts.filter(({ linked }) => linked); }
    get story() { return this.volumes.some(({ kind }) => kind === 'fiction'); }

    // ——— The shelf ———
    drawShelf() {
        const words = fold(this.filter), items = this.shelf.filter(({ title, books }) => fold(`${title} ${books.map(book => book.title).join(' ')}`).includes(words)), count = ({ books }) => this.wikis.filter(({ book }) => books.some(({ id }) => id === book)).length;
        const cover = book => book.cover ? h('img', { src: book.cover, alt: '', loading: 'lazy' }) : h('span', { class: 'wiki-no-cover' }, icon('book'));
        this.list.replaceChildren(...(items.length ? items.map(item => press([cover(item.books[0]), h('span', {}, item.title, count(item) > 0 && h('small', {}, item.series ? t('wikiView.sharedBy', { count: item.books.length }) : t('wikiView.savedCount', { count: count(item) })))], () => this.choose(item.id), { 'aria-pressed': String(item === this.chosen) })) : [h('p', { class: 'wiki-empty-filter' }, t('wikiView.noBook'))]));
        this.narrow.replaceChildren(...this.shelf.map(item => h('option', { value: item.id, selected: item === this.chosen }, `${count(item) ? '✓ ' : ''}${item.title}`)));
    }

    // ——— The wiki ———
    draw() {
        this.concepts?.stop(); this.concepts = null;
        this.menus?.abort(); this.menus = new AbortController();
        const { chosen, volumes } = this, address = new URL(location.origin + '/wiki');
        address.searchParams.set('book', chosen.id); if (this.entry && this.entry !== BOOK_PAGE) address.searchParams.set('title', this.entry); if (this.view === 'links') address.searchParams.set('view', 'links');
        history.replaceState(history.state, '', address);
        const newest = volumes.reduce((a, b) => !a || b.created > a.created ? b : a, null), cover = chosen.books[0].cover;
        const heading = h('header', { id: 'wiki-heading', class: volumes.length ? 'is-compact' : null }, h('div', { id: 'wiki-cover', 'aria-hidden': 'true' }, cover ? h('img', { src: cover, alt: '' }) : h('span', { class: 'wiki-no-cover' }, icon('book'))),
            h('div', {}, h('h2', {}, this.earlier?.title || chosen.title), h('p', { id: 'wiki-place' }, newest ? [newest.model, new Date(newest.created).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ') : t('wikiView.sharing'))),
            volumes.length > 0 && h('div', { class: 'wiki-controls' }, press(t(this.settings ? 'wiki.openWiki' : 'wiki.backToRecords'), () => { this.settings = !this.settings; this.earlier = null; this.draw(); })));
        this.status = h('div', { class: 'wiki-writing' });
        if (this.settings || !volumes.length) { this.body.replaceChildren(heading, this.status, this.records(), this.form()); this.drawWork(); return; }
        const shown = volumes.map(wiki => ({ wiki, limit: this.limit(wiki) }));
        Object.assign(this, entriesOf(shown)); this.weights = weigh(this.open, this.alias);
        this.link = linker(this.open, this.alias, key => this.go(key));
        this.stage = h('div');
        const tab = (view, name, label) => press([icon(name), label], () => { this.view = view; this.draw(); }, { 'aria-pressed': String(this.view === view) });
        const bar = h('div', { class: 'wiki-viewbar' }, h('nav', { class: 'wiki-views', 'aria-label': t('wiki.viewLabel') }, tab('pages', 'book', t('wiki.articles')), tab('links', 'network', t('wiki.connections'))),
            !this.earlier && h('div', { class: 'wiki-viewbar-side' }, this.status, press([icon('note'), t('wiki.remarkOpen')], () => { this.asking = !this.asking; this.draw(); if (this.asking) this.body.querySelector('#wiki-remark textarea')?.focus(); }, { id: 'wiki-remark-open', 'aria-expanded': String(this.asking) })));
        this.body.replaceChildren(heading, this.limitBar(), bar, ...(this.asking ? [this.remark()] : []), this.stage, this.sources());
        this.drawWork();
        if (this.view === 'links') this.drawLinks(); else this.drawPages();
    }
    go(key, { back = false } = {}) {
        if (!back && this.entry && this.entry !== key) this.trail.push(this.entry);
        this.entry = key; this.draw();
        if (this.view === 'pages') { const article = this.body.querySelector('#wiki-article'); article?.focus({ preventScroll: true }); if (article && article.getBoundingClientRect().top < 0) article.scrollIntoView(); } else this.concepts?.focus();
    }
    drawLinks() {
        const { open, alias, weights, chosen } = this, found = open.some(({ key }) => key === this.entry) ? this.entry : null;
        const lead = entry => { const page = entry.volumes.findLast(({ page: own }) => own)?.page; return page?.parts.filter(({ kind }) => kind === 'lead').map(({ text }) => text).join(' ') || entry.volumes[0].facts[0]?.text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_, name, label) => label || name) || ''; };
        this.concepts = drawConcepts({
            open, alias, weights, center: found, title: chosen.title, series: Boolean(chosen.series), leadOf: lead, typeOf: entry => entry.volumes.findLast(({ page }) => page)?.page.type || entry.topic,
            image: entry => { const home = entry.volumes.findLast(({ picture }) => picture); return home && `/api/books/${home.wiki.book}/wiki/pictures/${encodeURIComponent(home.article)}?v=${home.picture}`; },
            go: key => { this.entry = key; this.draw(); this.concepts.focus(); }, read: key => { this.view = 'pages'; this.go(key); }
        });
        this.stage.replaceChildren(open.length ? this.concepts.element : this.nothing());
    }
    nothing() { return h('div', { class: 'wiki-empty-filter' }, h('p', {}, t('wikiView.nothingOpen')), press(t('wikiView.showAll'), () => { this.all = true; this.draw(); })); }
    drawPages() {
        const { open, chosen, volumes } = this, topics = topicsOf(open, this.story), books = chosen.series ? volumes : volumes.filter(({ own }) => own);
        if (!open.length) { this.stage.replaceChildren(this.nothing()); return; }
        const asked = this.entry, there = open.find(({ key }) => key === (this.alias.get(asked) || asked)), book = books.find(({ book: id }) => asked === `${BOOK_PAGE}${id}`);
        const entry = there || (!book && open.reduce((a, b) => this.weights.get(b.key) > this.weights.get(a.key) ? b : a)), current = book ? asked : entry.key;
        const item = (key, title) => press(title, () => this.go(key), { 'aria-pressed': String(key === current) });
        const sections = [...(books.length ? [{ title: t('wikiView.books'), items: books.map(wiki => [`${BOOK_PAGE}${wiki.book}`, wiki.title]) }] : []), ...topics.map(({ title, entries }) => ({ title, items: entries.map(({ key, title: name }) => [key, name]) }))];
        const list = h('nav', { id: 'wiki-index-list', 'aria-label': t('wiki.contentsLabel') }, sections.map(({ title, items }) => h('section', {}, h('h3', {}, title), items.map(([key, name]) => item(key, name)))));
        const find = h('input', { type: 'search', id: 'wiki-index-filter', placeholder: t('wiki.findPage'), 'aria-label': t('wiki.findPage'), oninput: () => {
            const words = fold(find.value);
            for (const section of list.children) { let any = false; for (const button of section.querySelectorAll('button')) { button.hidden = !fold(button.textContent).includes(words); any ||= !button.hidden; } section.hidden = !any; }
        } });
        const jump = h('select', { id: 'wiki-jump', 'aria-label': t('wiki.choosePage'), onchange: () => this.go(jump.value) }, sections.map(({ title, items }) => h('optgroup', { label: title }, items.map(([key, name]) => h('option', { value: key, selected: key === current }, name)))));
        const back = this.trail.at(-1), backTitle = back && (open.find(({ key }) => key === back)?.title || volumes.find(({ book: id }) => back.endsWith(id))?.title);
        const view = {
            alias: this.alias, link: this.link, wikiOf: id => volumes.find(({ book: own }) => own === id), series: chosen.series, numberOf: wiki => this.numberOf(wiki), bar: item_ => this.pageBar(item_), bookBar: wiki => this.bookBar(wiki),
            drawing: ({ wiki, article }) => { const job = this.work.find(({ kind, book: id, subject }) => kind === 'picture' && id === wiki.book && subject === article); return job && t(job.state === 'waiting' ? 'server.drawQueued' : 'server.drawingPicture'); },
            draw: ({ wiki, article }) => this.withWriter(options => this.work.start(`/books/${wiki.book}/wiki/pictures/${encodeURIComponent(article)}`, options)),
            removePicture: async ({ wiki, article }) => { if (!await askConfirm({ title: t('wikiPage.removePicture'), message: t('wikiView.askDeletePicture'), confirmLabel: t('common.delete'), danger: true })) return; await api(`/books/${wiki.book}/wiki/pictures/${encodeURIComponent(article)}`, { method: 'DELETE' }); await this.again(); },
            talk: ({ wiki, article }) => chat.talk({ book: wiki.book, character: article }), showMap: key => { this.view = 'links'; this.entry = key; this.draw(); }
        };
        const article = book ? drawBook({ wiki: book, page: openPage(book.own, new Map([[book.book, this.limit(book)]]), this.limit(book) > 0), number: this.numberOf(book), series: chosen.series }, view) : drawEntry(entry, view);
        this.stage.replaceChildren(h('div', { id: 'wiki-columns' }, h('div', { id: 'wiki-index' }, find, jump, list),
            h('div', {}, backTitle && press([icon('back'), backTitle], () => { this.go(this.trail.pop(), { back: true }); }, { class: 'wiki-back' }), asked && !there && !book && h('p', { class: 'wiki-empty-filter' }, t('wikiView.entryLater', { title: asked })), article)));
        const pressed = list.querySelector('[aria-pressed=true]');   // only the list moves, not the page
        if (pressed) list.scrollTop = pressed.offsetTop - list.offsetTop - list.clientHeight / 2;
    }
    numberOf(wiki) { return volumeOf(wiki.title)?.volume || this.chosen.books.findIndex(({ id }) => id === wiki.book) + 1; }
    sources() { const { series } = this.chosen; return h('details', { id: 'wiki-references' }, h('summary', {}, t('wikiView.howMade')), h('p', {}, t(series ? 'wikiView.sourcesSeries' : 'wikiView.sourcesMap'))); }

    // ——— How far it is shown ———
    limitBar() {
        const { volumes, chosen, story } = this, total = this.open.length + this.hidden, summary = h('p', { class: 'wiki-filter-summary', role: 'status' }, this.hidden ? t('wikiView.someOpen', { open: this.open.length, total }) : t('wikiView.allOpen', { count: total }));
        if (this.earlier) return h('div', { class: 'wiki-filter-bar' }, h('div', { class: 'wiki-filter-inputs' }, h('span', {}, t('wikiView.earlierReading')), press(t('wiki.backToRecords'), () => { this.settings = true; this.earlier = null; this.choose(chosen.id).then(() => { this.settings = true; this.draw(); }); }), summary));
        const mode = h('select', { 'aria-label': t('wiki.spoilerFilter'), onchange: () => { this.all = mode.value === 'all'; this.draw(); } }, h('option', { value: 'read', selected: !this.all && story }, t('wiki.viewFiction')), h('option', { value: 'all', selected: this.all || !story }, t('wiki.viewNonfiction')));
        const active = volumes.find(wiki => this.limit(wiki) < 1) || volumes.at(-1), limit = this.limit(active), wide = story && !this.all;
        const setLimit = (wiki, value) => { this.limits.set(wiki.book, value); this.draw(); };
        const percent = () => t('wikiPage.percent', { n: Math.round(100 * limit) }), readout = h('span', { class: 'series-slider-readout' }, percent());
        const slider = h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(100 * limit)), 'aria-label': t('wiki.limitSlider'), oninput: () => { readout.textContent = t('wikiPage.percent', { n: slider.value }); }, onchange: () => setLimit(active, Number(slider.value) / 100) });
        const strip = chosen.series && wide && h('div', { class: 'series-finished' }, h('span', {}, t('wiki.finishedVolume')), h('div', { class: 'series-segments', role: 'group', 'aria-label': t('wiki.finishedVolume') }, volumes.map((wiki, i) => {
            const own = this.limit(wiki), state = own >= 1 ? 'done' : own > 0 ? 'active' : 'locked';
            return press(String(this.numberOf(wiki)), () => { volumes.forEach((other, n) => { if (n <= i) this.limits.set(other.book, 1); else this.limits.set(other.book, 0); }); this.draw(); }, { class: 'series-seg', 'data-state': state, title: wiki.title, 'aria-label': t('wikiView.toEndOfBook', { n: this.numberOf(wiki) }), 'aria-pressed': String(own >= 1), style: state === 'active' ? `--read: ${100 * own}%` : null });
        })));
        return h('div', { class: 'wiki-filter-bar' }, h('div', { class: 'wiki-filter-inputs' }, h('label', {}, t('wiki.viewMode'), mode), strip, wide && h('label', { class: 'series-slider-wrap' }, readout, slider), this.limits.size > 0 && wide && press(t('wiki.resetToReadingPos'), () => { this.limits.clear(); this.draw(); }, { class: 'series-reset-btn', title: t('wikiView.resetTitle') }), summary));
    }

    // ——— Who writes ———
    writerSelect() {
        const select = h('select', {}, modelGroups(this.accounts, this.writer));
        if (!select.selectedOptions.length && select.options.length) select.selectedIndex = 0;
        const signal = this.menus?.signal || this.leaving.signal;
        queueMicrotask(() => { if (!signal.aborted) attachModelMenu(select, { signal }); });
        return select;
    }
    optionsOf(select) { const { provider, id: model, think: level } = select.selectedOptions[0]?.dataset || {}; return provider ? this.writer = { provider, model, level } : null; }
    /** Runs with the model that wrote last; the first time it is asked which one. */
    async withWriter(run) {
        if (!this.writers.length) { chat.open({ accounts: true }); return; }
        if (this.writer && this.writers.some(({ id, models }) => id === this.writer.provider && models.some(({ id: model }) => model === this.writer.model))) { await run(this.writer); return; }
        const select = this.writerSelect(), dialog = openWindow(t('wikiView.chooseAccount'), h('form', { class: 'form', onsubmit: event => { event.preventDefault(); const options = this.optionsOf(select); dialog.close(); run(options); } }, h('label', {}, t('wikiView.writer'), select), h('p', {}, t('wikiView.writeCost')), h('button', { type: 'submit', class: 'main' }, t('common.save'))));
    }
    /** Changing the writer changes who writes everything from then on. */
    writerRow() { const select = this.writerSelect(); select.addEventListener('change', () => this.optionsOf(select)); this.optionsOf(select); return h('label', { class: 'wiki-by' }, t('wikiView.writer'), select); }
    pageBar(entry) {
        if (this.earlier) return null;
        const { volumes } = entry, job = this.work.find(({ kind, subject }) => kind === 'pages' && volumes.some(({ article }) => article === subject)), joint = volumes.find(({ page }) => page?.covers), missing = volumes.filter(({ unwritten }) => unwritten);
        if (job) return h('div', { class: 'wiki-write', role: 'status' }, t(job.state === 'waiting' ? 'wikiView.waitingThis' : 'wikiView.writingThis'));
        const [note, label] = joint ? missing.length ? [t('wikiView.volumesMissing', { count: missing.length }), 'wikiView.writeOthers'] : [] : volumes.length > 1 && missing.length < volumes.length ? [t('wikiWork.apart', { count: volumes.length }), 'wikiWork.join'] : missing.length ? [t('wikiView.notesOnly'), 'wikiView.writeThis'] : [];
        const { wiki, article } = volumes[0];
        return note ? h('div', { class: 'wiki-write' }, h('span', {}, note), press(t(label), () => this.withWriter(async options => { if (await this.work.start(`/books/${wiki.book}/wiki/pages`, { ...options, subject: article })) this.draw(); }))) : null;
    }
    bookBar(wiki) { return wiki.own || this.earlier ? null : h('div', { class: 'wiki-write' }, h('span', {}, t('wikiView.writeCost')), press(t('wikiView.writeThis'), () => this.withWriter(options => this.work.start(`/books/${wiki.book}/wiki/pages`, { ...options, subject: BOOK_PAGE })))); }
    /** The line that tells what is being done, or what could be written. */
    drawWork() {
        if (!this.status) return;
        const mine = new Set(this.chosen?.books.map(({ id }) => id)), job = this.work.running.find(({ state }) => state === 'working') || this.work.running[0];
        if (job && job.kind !== 'picture' && job.kind !== 'portrait') {
            const what = { read: () => t('server.reviewingBook'), pages: () => mine.has(job.book) ? t('wikiView.writing') : t('wikiView.writingOther', { title: job.title }), remark: () => t('wiki.remarkFixing') }[job.kind](), part = job.total ? ` · %${Math.floor(100 * job.done / job.total)}` : '';
            this.status.replaceChildren(h('span', { role: 'status' }, [`${what}${job.kind === 'read' && !mine.has(job.book) ? ` ${job.title}` : ''}${part}`, timeLeft(job.left), this.work.running.length > 1 ? t('wikiWork.waiting', { count: this.work.running.length - 1 }) : ''].filter(Boolean).join(' · ')), press(t('wiki.stop'), () => this.work.stop(job.id)));
            return;
        }
        const missing = this.settings || this.earlier ? 0 : this.volumes.reduce((sum, { articles }) => sum + articles.filter(({ page }) => !page).length, 0), all = this.volumes.reduce((sum, { articles }) => sum + articles.length, 0);
        const halfRead = this.volumes.find(wiki => wiki.read_to);
        if (halfRead) this.status.replaceChildren(h('span', {}, t('wikiWork.halfRead', { title: halfRead.title })), press(t('wiki.resumeMap'), () => this.withWriter(options => this.work.start(`/books/${halfRead.book}/wiki`, { ...options, language: halfRead.language }))));
        else if (!missing) this.status.replaceChildren();
        else if (!this.writers.length) this.status.replaceChildren(h('span', {}, t(missing === all ? 'wikiView.onlyNotes' : 'wikiView.pagesMissing', { count: missing })), press(t('wiki.connectAccount'), () => chat.open({ accounts: true })));
        else if (!this.status.querySelector('select')) this.status.replaceChildren(h('span', { title: t('wikiView.writeCost') }, t('wikiView.pagesMissing', { count: missing })), this.writerRow(), press(t(missing === all ? 'wikiView.writePages' : 'wikiView.writeRest'), () => this.work.start(`/books/${this.volumes[0].book}/wiki/pages`, this.writer)));
    }

    // ——— Having something put right ———
    remark() {
        const last = [...this.work.jobs].reverse().find(({ kind, book }) => kind === 'remark' && this.volumes.some(wiki => wiki.book === book));
        const going = last && ['waiting', 'working'].includes(last.state), text = h('textarea', { rows: '2', maxlength: '2000', placeholder: t('wiki.remarkExample'), 'aria-label': t('wiki.remarkLabel') });
        const volume = h('select', { 'aria-label': t('notes.book') }, this.volumes.map(wiki => h('option', { value: wiki.book }, wiki.title)));
        const undone = async () => { try { await api(`/undo/${last.turn}`, { method: 'POST' }); toast(t('chatPanel.undone')); await this.work.stop(last.id); await this.again(); } catch (error) { toast(error.message); } };
        return h('section', { id: 'wiki-remark', 'aria-label': t('wiki.remarkOpen') },
            last && h('div', { id: 'wiki-remark-state', role: 'status' }, h('p', { class: last.state === 'failed' ? 'is-failed' : null }, going ? last.status ? `${t('wiki.remarkFixing')} ${last.status.slice(0, 120)}` : t('wiki.remarkLooking') : last.answer || last.error || t('wiki.remarkDone')),
                h('div', { class: 'wiki-remark-actions' }, going ? press(t('wiki.stop'), () => this.work.stop(last.id)) : last.answer && press(t('chatPanel.undoChanges'), undone))),
            !going && (this.writers.length ? h('form', { onsubmit: event => { event.preventDefault(); if (text.value.trim()) this.withWriter(async options => { if (await this.work.start(`/books/${volume.value}/wiki/remarks`, { ...options, text: text.value, subject: this.entry && !this.entry.startsWith(BOOK_PAGE) ? this.entry : undefined })) this.draw(); }); } },
                h('label', {}, t('wiki.remarkLabel'), text), this.volumes.length > 1 && volume, h('p', { id: 'wiki-remark-hint' }, t('wiki.remarkHint')),
                h('div', { class: 'wiki-remark-actions' }, h('button', { type: 'submit', class: 'wiki-go' }, t('wiki.remarkSend')), press(t('common.cancel'), () => { this.asking = false; this.draw(); })))
                : h('div', {}, h('p', {}, t('wiki.remarkNoAccount')), press(t('wiki.connectAccount'), () => chat.open({ accounts: true })))));
    }

    // ——— Records, and making one ———
    records() {
        const ids = new Set(this.chosen.books.map(({ id }) => id)), own = [...ids].flatMap(id => this.wikis.filter(({ book }) => book === id)), title = id => this.books.find(book => book.id === id)?.title;
        if (!own.length) return '';
        const day = time => new Date(time).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        const row = wiki => h('div', { class: 'wiki-version' },
            press([h('span', {}, this.chosen.series ? title(wiki.book) : day(wiki.created)), h('small', {}, [this.chosen.series && day(wiki.created), wiki.model, t('conceptMap.count', { count: wiki.articles }), !wiki.current && t('wikiView.earlierReading')].filter(Boolean).join(' · '))], async () => {
                if (wiki.current) { this.settings = false; this.draw(); return; }
                const volumes = await this.fetch([wiki]); if (volumes) { this.volumes = volumes; this.earlier = volumes[0]; this.settings = false; this.entry = null; this.draw(); }
            }),
            press(icon('trash'), async () => {
                if (!await askConfirm({ title: t('wikiView.confirmDelete'), message: t('wikiView.askDelete', { name: `${title(wiki.book)}, ${day(wiki.created)}` }), confirmLabel: t('common.delete'), danger: true })) return;
                try { await api(`/wikis/${wiki.id}`, { method: 'DELETE' }); toast(t('wikiView.deleted')); this.wikis = this.wikis.filter(({ id }) => id !== wiki.id); this.setShelf(); await this.choose((this.shelf.find(({ books }) => books.some(({ id }) => ids.has(id)))).id); } catch (error) { toast(error.message); }
            }, { 'aria-label': t('wikiView.deleteRecord', { name: day(wiki.created) }) }));
        return h('section', { id: 'wiki-saved' }, h('h3', {}, t('wiki.savedWikis')), h('div', { id: 'wiki-versions' }, own.map(row)));
    }
    form() {
        const { chosen, writers } = this, book = h('select', { 'aria-label': t('notes.book') }, chosen.books.map(({ id, title }) => h('option', { value: id }, title))), select = this.writerSelect();
        const kind = h('select', { 'aria-label': t('wiki.kindLabel') }, [['', 'wiki.kindAuto'], ['fiction', 'wiki.kindFiction'], ['nonfiction', 'wiki.kindNonfiction']].map(([value, label]) => h('option', { value }, t(label))));
        const language = h('select', { 'aria-label': t('wiki.language') }, LANGUAGES.map(name => h('option', { value: name, selected: name === (this.volumes[0]?.language || (locale().startsWith('en') ? 'English' : 'Türkçe')) }, name)));
        const make = event => { event.preventDefault(); const options = this.optionsOf(select); this.work.start(`/books/${book.value}/wiki`, { ...options, kind: kind.value || null, language: language.value, anew: this.wikis.some(({ book: id, current }) => current && id === book.value) }).then(begun => { if (begun) this.body.scrollIntoView(); }); };
        return h('form', { id: 'wiki-form', onsubmit: make }, h('fieldset', { id: 'wiki-options' }, h('legend', {}, t('wiki.optionsLegend')), h('p', { id: 'wiki-page-hint' }, t(chosen.books.length > 1 ? 'wikiView.hintSeries' : 'wikiView.hintEpub')),
            chosen.books.length > 1 && h('label', {}, t('notes.book'), book),
            h('div', { class: 'wiki-fields' }, h('label', { id: 'wiki-kind-label' }, t('wiki.kind'), kind), h('label', { id: 'wiki-language-label' }, t('wiki.language'), language)),
            writers.length > 0 && h('div', { class: 'wiki-models' }, h('label', {}, t('wiki.model'), select)),
            h('p', { id: 'wiki-sharing' }, t(writers.length ? 'wikiView.writeCost' : 'wikiView.sharingConnect')),
            writers.length ? h('button', { type: 'submit', id: 'wiki-create' }, t(this.volumes.length ? 'wiki.regenerate' : 'characterChat.makeWiki')) : press(t('wiki.connectAccount'), () => chat.open({ accounts: true }), { id: 'wiki-connect' })));
    }
    leave() { this.leaving.abort(); this.menus?.abort(); this.concepts?.stop(); this.stopLanguage?.(); }
}

export function showWiki(container) { const wiki = new Wiki(container); return () => wiki.leave(); }
