// The reading assistant drawer beside the book or library. It stays open while the reader moves around.
import { h, api, icon, stream, toast } from './ui.js';
import { onLanguage, locale, t } from '../frontend/src/i18n/index.js';
import { fold } from './fold.js';
import { markdown, copyText } from './markdown.js';
import { modelGroups } from './model-options.js';
import { attachModelMenu, mountAccountsPanel } from './bridge.js';

const SCOPES = { auto: 'scopeAuto', series: 'scopeSeries', chosen: 'scopeSelected', library: 'scopeLibrary', book: 'scopeBook' };
const INITIAL_CHAT_COUNT = 6;
const wideQuery = matchMedia('(min-width: 780px)');

function relativeAge(ts) {
    if (!ts) return '';
    const min = Math.floor(Math.max(0, Date.now() - ts) / 60000);
    if (min < 1) return t('chatPanel.now');
    if (min < 60) return t('chatPanel.minutes', { count: min });
    const hr = Math.floor(min / 60);
    if (hr < 24) return t('chatPanel.hours', { count: hr });
    const day = Math.floor(hr / 24);
    if (day < 30) return t('chatPanel.days', { count: day });
    return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(ts);
}

export class Chat {
    chat = null; options = { scope: 'auto', books: [], spoilers: false }; accounts = []; chats = []; books = [];
    view = 'chat'; chosen = ''; editedPassage = false; running = false; following = null;
    sidebarOpen = wideQuery.matches; showAllChats = false; pendingDeleteId = null; confirmActiveDelete = false; searchQuery = '';
    leaving = new AbortController();

    /** `where()` tells what the reader sees: { book, view }; `show(source)` opens a place; `changed()` follows a data change. */
    constructor({ where, show, changed }) {
        Object.assign(this, { where, show, changed });
        this.build();
        this.onWideChange = event => { this.sidebarOpen = event.matches; if (this.opened) this.syncUi(); };
        wideQuery.addEventListener?.('change', this.onWideChange);
        this.stopLanguage = onLanguage(() => { this.localize(); if (this.opened) this.syncUi(); });
    }

    build() {
        const el = (tag, attrs, ...kids) => h(tag, attrs, ...kids);
        this.title = el('h2', { id: 'ai-title' });
        this.location = el('p', { id: 'ai-location' });
        this.newBtn = el('button', { type: 'button', id: 'ai-new-chat', onclick: () => this.begin() });
        this.closeBtn = el('button', { type: 'button', id: 'ai-close', onclick: () => this.close() }, '×');
        this.tabAccounts = el('button', { type: 'button', 'data-view': 'accounts', onclick: () => this.chooseTab('accounts') });
        this.tabChat = el('button', { type: 'button', 'data-view': 'chat', onclick: () => this.chooseTab('chat') });
        this.nav = el('nav', {}, this.tabAccounts, this.tabChat);

        this.accountsHost = el('div', { id: 'ai-accounts-host' });
        this.accountsPanel = mountAccountsPanel?.(this.accountsHost, {
            onStatus: text => { this.status.textContent = text; },
            onChanged: () => this.load()
        }) || { element: this.accountsHost, render() {}, cancelLogin: async () => {}, isLoggingIn: () => false, unmount() {} };

        this.sidebarTitle = el('strong', {});
        this.sidebarNew = el('button', { type: 'button', id: 'ai-sidebar-new', onclick: () => this.begin() });
        this.searchInput = el('input', { type: 'search', class: 'ai-chat-search', oninput: () => { this.searchQuery = this.searchInput.value; this.renderChats(); } });
        this.chatList = el('div', { id: 'ai-chat-list', role: 'list' });
        this.chatMore = el('button', { type: 'button', id: 'ai-chat-more', hidden: true, onclick: () => { this.showAllChats = !this.showAllChats; this.renderChats(); } });
        this.sidebar = el('aside', { id: 'ai-sidebar' }, el('div', { class: 'ai-sidebar-head' }, this.sidebarTitle, this.sidebarNew), this.searchInput, this.chatList, this.chatMore);

        this.chatsCount = el('span', { id: 'ai-chats-count' }, '0');
        this.chatsToggle = el('button', { type: 'button', id: 'ai-chats-toggle', onclick: () => { this.sidebarOpen = !this.sidebarOpen; this.syncUi(); } });
        this.model = el('select', { id: 'ai-model', onchange: () => this.pickModel() });
        this.modelLabel = el('label', { id: 'ai-model-label', hidden: true }, this.model);
        this.deleteActive = el('button', { type: 'button', id: 'ai-delete-active', hidden: true, onclick: () => { this.confirmActiveDelete = !this.confirmActiveDelete; this.syncUi(); } }, icon('trash'));
        this.deleteText = el('span', {});
        this.deleteOk = el('button', { type: 'button', id: 'ai-delete-confirm', class: 'danger-btn', onclick: () => { if (this.chat?.id) this.removeChat(this.chat.id); } });
        this.deleteCancel = el('button', { type: 'button', id: 'ai-delete-cancel', onclick: () => { this.confirmActiveDelete = false; this.syncUi(); } });
        this.deleteBar = el('div', { id: 'ai-delete-bar', class: 'ai-delete-bar', hidden: true }, this.deleteText, this.deleteOk, this.deleteCancel);

        this.scopeSummary = el('summary', { id: 'ai-scope-summary' });
        this.scopeSelect = el('select', { id: 'ai-scope-mode', onchange: () => { this.options.scope = this.scopeSelect.value; this.syncScope(); this.loadBooks(); } });
        this.scopeLabelText = el('span', {});
        this.scopeLabel = el('label', {}, this.scopeLabelText, this.scopeSelect);
        this.spoilerLabel = el('span', {});
        this.spoilerToggle = el('button', { type: 'button', id: 'ai-spoiler-toggle', onclick: () => { this.options.spoilers = !this.options.spoilers; this.syncScope(); } });
        this.spoilerHint = el('small', { class: 'ai-hint' });
        this.scopeBooksTitle = el('small', {});
        this.scopeAll = el('button', { type: 'button', id: 'ai-scope-all', onclick: () => { this.options.scope = 'chosen'; this.options.books = this.books.map(b => b.id); this.syncScope(); } });
        this.scopeNone = el('button', { type: 'button', id: 'ai-scope-none', onclick: () => { this.options.books = []; this.syncScope(); } });
        this.scopeBookList = el('div', { id: 'ai-scope-book-list' });
        this.scopeBooksWrap = el('div', { id: 'ai-scope-books-wrap', hidden: true }, el('div', { class: 'ai-row ai-scope-actions' }, this.scopeBooksTitle, el('div', {}, this.scopeAll, this.scopeNone)), this.scopeBookList);
        this.scopeDetails = el('details', { id: 'ai-scope' }, this.scopeSummary, el('div', { class: 'ai-scope-controls' }, this.scopeLabel, el('div', { class: 'ai-row' }, this.spoilerLabel, this.spoilerToggle), this.spoilerHint, this.scopeBooksWrap));

        this.contextSummary = el('summary', { id: 'ai-context-title' });
        this.passage = el('textarea', { id: 'ai-passage', maxLength: 12000, rows: 4, oninput: () => { this.editedPassage = true; this.syncContext(); } });
        this.refreshBtn = el('button', { type: 'button', id: 'ai-refresh', onclick: () => this.refreshContext() });
        this.contextDetails = el('details', { id: 'ai-context', hidden: true }, this.contextSummary, this.passage, this.refreshBtn);

        this.log = el('div', { id: 'ai-log', role: 'log', 'aria-live': 'polite', onscroll: () => this.syncScrollBtn() });
        this.scrollBtn = el('button', { type: 'button', class: 'ai-scroll-down', hidden: true, onclick: () => this.scrollBottom(true) }, icon('down'));
        this.logWrap = el('div', { class: 'ai-log-wrap' }, this.log, this.scrollBtn);

        this.quote = el('div', { class: 'asked', hidden: true });
        this.input = el('textarea', { id: 'ai-question', rows: 2, maxLength: 20000, oninput: () => this.syncButtons(), onkeydown: event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); this.ask(); } } });
        this.sharing = el('small', { id: 'ai-sharing' });
        this.send = el('button', { type: 'submit', id: 'ai-send' });
        this.form = el('form', { id: 'ai-form', onsubmit: event => { event.preventDefault(); this.ask(); } }, this.quote, this.input, el('div', { class: 'ai-row' }, this.sharing, this.send));

        this.main = el('div', { id: 'ai-main' }, el('div', { class: 'ai-row ai-toolbar' }, this.chatsToggle, this.modelLabel, this.deleteActive), this.deleteBar, this.scopeDetails, this.contextDetails, this.logWrap, this.form);
        this.work = el('section', { id: 'ai-work', hidden: true }, this.sidebar, this.main);
        this.status = el('span', { id: 'ai-status', role: 'status' });
        this.stop = el('button', { type: 'button', id: 'ai-stop', hidden: true, onclick: () => this.stopTurn() });
        this.element = el('aside', {
            id: 'personal-ai', class: 'chat', 'aria-labelledby': 'ai-title', 'aria-hidden': 'true', inert: true,
            onkeydown: event => { if (event.key === 'Escape') { event.stopPropagation(); this.close(); } }
        }, el('header', {}, el('div', {}, this.title, this.location), el('div', { class: 'ai-header-actions' }, this.newBtn, this.closeBtn)), this.nav, this.accountsHost, this.work, el('footer', {}, this.status, this.stop));
        document.body.append(this.element);
        this.unmountModelMenu = attachModelMenu(this.model, { signal: this.leaving.signal });
        this.localize();
    }

    localize() {
        this.title.textContent = t('chat.title');
        this.newBtn.textContent = this.sidebarNew.textContent = t('chat.newChat');
        this.newBtn.title = t('chat.newChatTitle');
        this.closeBtn.setAttribute('aria-label', t('common.close'));
        this.nav.setAttribute('aria-label', t('chat.navAria'));
        this.tabAccounts.textContent = t('chat.tabAccounts');
        this.tabChat.textContent = t('chat.tabChat');
        this.sidebar.setAttribute('aria-label', t('chat.historyAria'));
        this.sidebarTitle.textContent = t('chat.chatsHeading');
        this.searchInput.placeholder = t('chatPanel.searchChats');
        this.searchInput.setAttribute('aria-label', t('chatPanel.searchChats'));
        this.model.setAttribute('aria-label', t('chat.modelAria'));
        this.deleteActive.title = t('chat.deleteChat');
        this.deleteActive.setAttribute('aria-label', t('chat.deleteChat'));
        this.deleteText.textContent = t('chat.deleteConfirmText');
        this.deleteOk.textContent = t('common.delete');
        this.deleteCancel.textContent = t('chat.giveUp');
        this.scopeSelect.setAttribute('aria-label', t('chat.scopeAria'));
        this.scopeSelect.replaceChildren(...Object.keys(SCOPES).map(value => h('option', { value }, t(`chat.${SCOPES[value]}`))));
        this.scopeLabelText.textContent = t('chat.scopeLabel');
        this.spoilerLabel.textContent = t('chat.spoilerProtection');
        this.spoilerHint.textContent = t('chat.spoilerHint');
        this.scopeBooksTitle.textContent = t('chat.scopeBooksHeading');
        this.scopeAll.textContent = t('chat.selectAll');
        this.scopeNone.textContent = t('chat.clearAll');
        this.passage.setAttribute('aria-label', t('chat.passageAria'));
        this.passage.placeholder = t('chatPanel.passagePlaceholder');
        this.refreshBtn.textContent = t('chat.refreshPassage');
        this.log.setAttribute('aria-label', t('chat.logAria'));
        this.scrollBtn.title = t('chatPanel.scrollDown');
        this.scrollBtn.setAttribute('aria-label', t('chatPanel.scrollDown'));
        this.input.setAttribute('aria-label', t('chat.question'));
        this.input.placeholder = t('chat.questionPlaceholder');
        this.sharing.textContent = t('chatPanel.sharing');
        this.send.textContent = t('chat.send');
        this.stop.textContent = t('chatPanel.stop');
        this.syncScope();
        if (!this.chat && !this.running && this.accounts.length) this.renderEmpty();
        this.accountsPanel.render(this.accounts);
    }

    get opened() { return this.element.classList.contains('open'); }
    async open({ quote = '' } = {}) {
        const wasOpen = this.opened;
        this.element.inert = false;
        this.element.classList.add('open');
        this.element.setAttribute('aria-hidden', 'false');
        document.body.classList.add('chatting');
        this.refreshContext();
        if (quote) {
            this.setQuote(quote);
            this.passage.value = quote;
            this.contextDetails.open = true;
            if (this.accounts.some(a => a.linked)) this.chooseTab('chat');
        }
        this.syncUi();
        if (matchMedia('(pointer: fine)').matches) this.input.focus({ preventScroll: true });
        if (!wasOpen) {
            this.status.textContent = t('chatPanel.checkingAccounts');
            try { await this.load(); this.status.textContent = ''; }
            catch (error) { this.status.textContent = error.message; this.log.replaceChildren(h('p', { class: 'ai-empty' }, error.message)); }
        } else if (!this.chat && !this.running && this.accounts.length) {
            this.renderEmpty();
        }
    }
    close() {
        this.element.classList.remove('open');
        this.element.inert = true;
        this.element.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('chatting', 'chat-sidebar');
        this.confirmActiveDelete = false;
        this.pendingDeleteId = null;
        if (this.accountsPanel.isLoggingIn()) void this.accountsPanel.cancelLogin();
    }

    async load() {
        const [{ accounts, chosen }, chats] = await Promise.all([api('/accounts'), api('/chats').catch(() => [])]);
        if (this.leaving.signal.aborted) return;
        this.accounts = accounts;
        this.chats = chats;
        this.options = { scope: 'auto', books: [], spoilers: false, ...chosen, ...this.options };
        this.accountsPanel.render(accounts);
        this.drawModels();
        const linked = accounts.some(a => a.linked);
        this.chooseTab(linked ? this.view : 'accounts');
        if (!this.chat && !this.running) this.renderEmpty();
        this.syncUi();
    }

    async loadChats() { this.chats = await api('/chats').catch(() => this.chats); this.renderChats(); this.syncButtons(); }
    async loadBooks() {
        if (this.options.scope !== 'chosen' || this.books.length) return this.syncScope();
        this.books = (await api('/library').catch(() => ({ books: [] }))).books || [];
        this.syncScope();
    }

    drawModels() {
        const groups = modelGroups(this.accounts, this.options);
        this.model.replaceChildren(...groups);
        this.modelLabel.hidden = !this.model.options.length;
        if (this.model.options.length && !this.model.selectedOptions.length) this.model.selectedIndex = 0;
        this.pickModel();
    }

    pickModel() {
        const opt = this.model.selectedOptions[0];
        if (opt) Object.assign(this.options, { provider: opt.dataset.provider, model: opt.dataset.id, level: opt.dataset.think || '' });
        this.syncButtons();
    }

    chooseTab(next) {
        this.view = next;
        this.accountsHost.hidden = next !== 'accounts';
        this.work.hidden = next === 'accounts';
        this.syncUi();
        if (next === 'chat' && !this.chat && !this.log.childElementCount) this.renderEmpty();
    }

    refreshContext() {
        const { book, view = {} } = this.where() || {};
        this.currentBook = book || null;
        this.editedPassage = false;
        this.passage.value = view.selected || view.text || '';
        this.location.textContent = book ? (view.where || t('chatPanel.bookFallback')) : t('nav.library');
        this.syncContext();
    }

    syncContext() {
        this.contextDetails.hidden = !this.currentBook;
        const view = this.where()?.view || {};
        const place = this.chosen || view.selected ? t('chatPanel.selectedText') : (view.where || t('chatPanel.bookFallback'));
        this.contextSummary.textContent = t('chatPanel.passage', { place, length: this.passage.value.length.toLocaleString(locale()) });
    }

    syncScope() {
        const protectedOn = !this.options.spoilers;
        this.scopeSelect.value = this.options.scope;
        this.spoilerToggle.setAttribute('aria-pressed', String(protectedOn));
        this.spoilerToggle.textContent = t(protectedOn ? 'chatPanel.spoilerOn' : 'chatPanel.spoilerOff');
        this.spoilerToggle.title = t(protectedOn ? 'chatPanel.spoilerOnTitle' : 'chatPanel.spoilerOffTitle');
        const scope = t(`chatPanel.${SCOPES[this.options.scope] || 'scopeAuto'}`, { count: this.options.books.length });
        this.scopeSummary.textContent = t(protectedOn ? 'chatPanel.scopeProtected' : 'chatPanel.scopeOpen', { scope });
        this.scopeBooksWrap.hidden = this.options.scope !== 'chosen';
        const picked = new Set(this.options.books);
        this.scopeBookList.replaceChildren(...this.books.map(({ id, title }) => h('label', {}, h('input', {
            type: 'checkbox', checked: picked.has(id),
            onchange: event => { if (event.target.checked) picked.add(id); else picked.delete(id); this.options.books = [...picked]; this.syncScope(); }
        }), h('span', {}, title))));
    }

    syncButtons() {
        const linked = this.accounts.some(a => a.linked);
        this.tabAccounts.setAttribute('aria-pressed', String(this.view === 'accounts'));
        this.tabChat.setAttribute('aria-pressed', String(this.view === 'chat'));
        this.tabChat.disabled = !linked;
        this.chatsToggle.replaceChildren(`${t('chat.chatsHeading')} (`, this.chatsCount, ')');
        this.chatsCount.textContent = String(this.chats.length);
        this.chatsToggle.setAttribute('aria-expanded', String(this.sidebarOpen));
        this.newBtn.hidden = this.view !== 'chat';
        this.deleteActive.hidden = this.view !== 'chat' || !this.chat?.id;
        this.deleteBar.hidden = !this.confirmActiveDelete || !this.chat?.id;
        this.stop.hidden = !this.running;
        this.send.disabled = this.running || !this.model.options.length || !this.input.value.trim();
        for (const ctrl of [this.model, this.newBtn, this.sidebarNew, this.deleteActive, this.scopeSelect, this.spoilerToggle]) ctrl.disabled = this.running;
    }

    syncUi() {
        const hasSidebar = this.view === 'chat' && this.sidebarOpen;
        this.element.classList.toggle('has-sidebar', hasSidebar);
        document.body.classList.toggle('chat-sidebar', this.opened && hasSidebar);
        this.syncScope();
        this.syncContext();
        this.renderChats();
        this.syncButtons();
    }

    renderChats() {
        const q = fold(this.searchQuery.trim());
        const filtered = q ? this.chats.filter(c => fold(`${c.title} ${c.book_title || ''}`).includes(q)) : this.chats;
        const visible = q || this.showAllChats ? filtered : filtered.slice(0, INITIAL_CHAT_COUNT);
        if (!visible.length) {
            this.chatList.replaceChildren(h('small', { class: 'ai-empty' }, t(q ? 'chatPanel.noMatchingChats' : 'chatPanel.noChats')));
        } else {
            this.chatList.replaceChildren(...visible.map(chat => {
                const row = h('div', { class: 'ai-chat-row', role: 'listitem', 'data-active': String(chat.id === this.chat?.id) },
                    h('button', { type: 'button', class: 'ai-chat-pick', disabled: this.running, onclick: () => this.read(chat.id) },
                        h('span', { class: 'ai-chat-title' }, chat.title),
                        h('span', { class: 'ai-chat-meta' }, h('span', {}, chat.book_title || t(chat.book ? 'chatPanel.bookFallback' : 'nav.library')), h('span', {}, relativeAge(chat.updated)))));
                if (this.pendingDeleteId === chat.id) {
                    row.append(
                        h('button', { type: 'button', class: 'ai-chat-del-ok', disabled: this.running, onclick: () => this.removeChat(chat.id) }, t('chatPanel.delete')),
                        h('button', { type: 'button', class: 'ai-chat-del-no', 'aria-label': t('chat.giveUp'), onclick: () => { this.pendingDeleteId = null; this.renderChats(); } }, '×'));
                } else {
                    row.append(h('button', { type: 'button', class: 'ai-chat-del', disabled: this.running, title: t('chatPanel.deleteTitle'), 'aria-label': t('chatPanel.deleteNamed', { title: chat.title }), onclick: () => { this.pendingDeleteId = chat.id; this.renderChats(); } }, icon('trash')));
                }
                return row;
            }));
        }
        this.chatMore.hidden = Boolean(q) || filtered.length <= INITIAL_CHAT_COUNT;
        if (!this.chatMore.hidden) this.chatMore.textContent = this.showAllChats ? t('chatPanel.showLess') : t('chatPanel.showMore', { count: filtered.length - visible.length });
    }

    setQuote(text) {
        this.chosen = text;
        this.quote.hidden = !text;
        this.quote.replaceChildren(h('span', {}, text.length > 160 ? `${text.slice(0, 160)}…` : text), h('button', { type: 'button', class: 'ai-quote-clear', 'aria-label': t('chatPanel.clearQuote'), title: t('chatPanel.clearQuote'), onclick: () => { this.setQuote(''); this.syncContext(); } }, icon('close')));
        this.syncContext();
    }

    renderEmpty() {
        const linked = this.accounts.some(a => a.linked);
        if (!linked) {
            this.log.replaceChildren(h('div', { class: 'ai-empty' }, h('p', {}, t('chatPanel.connectPrompt')), h('button', { type: 'button', class: 'ai-starter', onclick: () => this.chooseTab('accounts') }, t('chatPanel.connectAccount'))));
            return;
        }
        const keys = this.currentBook ? ['starterBook1', 'starterBook2', 'starterBook3'] : ['starterLibrary1', 'starterLibrary2', 'starterLibrary3'];
        this.log.replaceChildren(h('div', { class: 'ai-empty' },
            h('p', {}, t(this.currentBook ? 'chatPanel.emptyBook' : 'chatPanel.emptyLibrary')),
            h('div', { class: 'ai-starters' }, keys.map(key => h('button', { type: 'button', class: 'ai-starter', onclick: () => { this.input.value = t(`chatPanel.${key}`); this.syncButtons(); this.ask(); } }, t(`chatPanel.${key}`))))));
    }

    begin() {
        this.chat = null; this.following = null; this.running = false; this.confirmActiveDelete = false; this.pendingDeleteId = null;
        if (!wideQuery.matches) this.sidebarOpen = false;
        this.status.textContent = '';
        this.renderEmpty();
        this.syncUi();
        if (matchMedia('(pointer: fine)').matches) this.input.focus({ preventScroll: true });
    }

    async read(id) {
        if (this.running) return;
        this.pendingDeleteId = null; this.confirmActiveDelete = false;
        try {
            const chat = await api(`/chats/${id}`);
            this.chat = chat;
            this.options = { ...this.options, ...chat.options };
            this.drawModels();
            if (!wideQuery.matches) this.sidebarOpen = false;
            this.log.replaceChildren(...chat.messages.map(msg => this.said(msg)));
            this.scrollBottom(false);
            this.syncUi();
            if (chat.running) await this.follow(`/chats/${id}/turn`);
        } catch (error) { toast(error.message); }
    }

    async removeChat(id) {
        this.pendingDeleteId = null; this.confirmActiveDelete = false;
        try {
            await api(`/chats/${id}`, { method: 'DELETE' });
            this.chats = this.chats.filter(c => c.id !== id);
            if (this.chat?.id === id) this.begin();
            else this.renderChats();
            this.syncButtons();
            this.status.textContent = t('chatPanel.chatDeleted');
        } catch (error) { toast(error.message); }
    }

    stopTurn() {
        if (!this.chat?.id) return;
        this.status.textContent = t('chatPanel.stopping');
        api(`/chats/${this.chat.id}/turn`, { method: 'DELETE' }).catch(error => toast(error.message));
    }

    said({ id, role, text, sources = [], changed }) {
        if (role === 'user') {
            const copy = h('button', { type: 'button', class: 'ai-msg-copy', 'aria-label': t('chatPanel.copyMessage'), title: t('chatPanel.copyMessage'), onclick: () => copyText(text, copy) }, icon('copy'));
            return h('div', { class: 'ai-user-wrap' }, copy, h('div', { class: 'ai-user' }, text));
        }
        const known = new Map(sources.map(source => [source.id, source]));
        const cite = (place, label) => {
            const source = known.get(place);
            return source && h('button', { type: 'button', class: 'ai-inline-cite', title: `${source.title} · ${source.where}\n${source.quote}`, onclick: () => this.show(source) }, label || source.where);
        };
        const sourceBar = sources.length ? h('div', { class: 'ai-sources' }, sources.map(source => h('button', { type: 'button', class: 'ai-source-link', title: `${source.title} · ${source.where}\n${source.quote}`, onclick: () => this.show(source) }, icon('book'), source.where))) : null;
        const copy = h('button', { type: 'button', class: 'ai-msg-copy', 'aria-label': t('chatPanel.copyMessage'), title: t('chatPanel.copyMessage'), onclick: () => copyText(text, copy) }, icon('copy'));
        const undo = changed ? h('button', { type: 'button', class: 'ai-msg-undo', onclick: async () => { try { await api(`/undo/${id}`, { method: 'POST' }); undo.remove(); this.changed(); toast(t('chatPanel.undone')); } catch (error) { toast(error.message); } } }, icon('undo'), t('chatPanel.undoChanges')) : null;
        return h('div', { class: 'ai-answer' }, ...markdown(text, cite), sourceBar, h('div', { class: 'ai-msg-actions' }, copy, undo));
    }

    nearBottom() { return this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 120; }
    syncScrollBtn() { this.scrollBtn.hidden = this.nearBottom(); }
    scrollBottom(smooth) {
        const behavior = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto';
        this.log.scrollTo({ top: this.log.scrollHeight, behavior });
        this.scrollBtn.hidden = true;
    }

    async ask() {
        const question = this.input.value.trim();
        if (!question || this.running || this.send.disabled) return;
        const { book, view = {} } = this.where() || {};
        const selected = this.chosen || (this.editedPassage ? this.passage.value.trim() : view.selected);
        if (!this.chat) this.log.replaceChildren();
        this.log.append(this.said({ role: 'user', text: question }));
        this.input.value = '';
        this.setQuote('');
        const done = await this.follow('/chats', { method: 'POST', body: { chat: this.chat?.id, question, book, view: { ...view, selected }, options: this.options } });
        if (!done && !this.input.value) this.input.value = question;
        this.syncButtons();
    }

    /** Buttons that go on with another account of the same company. */
    otherAccounts() {
        const { id, accounts = [] } = this.accounts.find(account => account.id === this.options.provider) || {};
        return accounts.filter(({ used }) => !used).map(({ number }) => h('button', {
            type: 'button', class: 'ai-go-on', onclick: async () => {
                try { await api(`/accounts/${id}/use`, { method: 'PUT', body: { number } }); toast(t('chatPanel.switchedAsk', { n: number })); this.accounts = (await api('/accounts')).accounts; this.input.focus(); } catch (error) { toast(error.message); }
            }
        }, t('chatPanel.goOnWith', { n: number })));
    }

    async follow(path, request) {
        const activity = h('p', { class: 'ai-activity', role: 'status' }, t('chatPanel.thinking')), answer = h('div', { class: 'ai-answer' }), mine = this.following = {};
        let text = '', drawn = 0, changed = false, begun = false, failed = false;
        const keepDown = run => { const down = this.nearBottom(); run(); if (down) this.scrollBottom(false); else this.syncScrollBtn(); };
        const draw = () => { drawn = 0; keepDown(() => answer.replaceChildren(...markdown(text.replace(/\[(?:B\d+:\d+[\s,;]*)+\]?/gu, '')))); };
        this.running = true;
        this.status.textContent = t('chatPanel.answering', { name: this.accounts.find(a => a.id === this.options.provider)?.name || '' });
        this.syncButtons();
        this.log.append(answer, activity);
        this.scrollBottom(false);
        try {
            for await (const event of stream(path, request)) {
                if (this.following !== mine) return true;
                begun = true;
                if (event.chat) {
                    const prev = this.chats.find(c => c.id === event.chat.id);
                    const merged = { ...prev, ...event.chat };
                    this.chat = event.chat;
                    this.chats = [merged, ...this.chats.filter(c => c.id !== event.chat.id)];
                    this.renderChats();
                }
                if (event.delta) { text += event.delta; drawn ||= requestAnimationFrame(draw); }
                if (event.status) keepDown(() => { activity.textContent = event.status; this.status.textContent = event.status; });
                if (event.changed) changed = true;
                if (event.message) { cancelAnimationFrame(drawn); keepDown(() => answer.replaceWith(this.said({ ...event.message, changed }))); }
                if (event.error) { failed = true; keepDown(() => { activity.before(h('p', { class: 'failed', role: 'alert' }, event.error, ['quota', 'signIn'].includes(event.reason) && this.otherAccounts())); this.status.textContent = event.error; }); }
            }
            if (this.following === mine && !failed) this.status.textContent = t('chatPanel.stored');
        } catch (error) {
            failed = true;
            if (this.following === mine) { activity.before(h('p', { class: 'failed', role: 'alert' }, error.message)); this.status.textContent = error.message; }
        }
        if (this.following !== mine) return true;
        activity.remove();
        if (!text) answer.remove();
        this.running = false;
        this.syncButtons();
        if (changed) this.changed();
        void this.loadChats();
        return begun && !failed;
    }

    destroy() {
        this.leaving.abort();
        wideQuery.removeEventListener?.('change', this.onWideChange);
        this.stopLanguage?.();
        this.accountsPanel.unmount?.();
        this.unmountModelMenu?.();
        document.body.classList.remove('chatting', 'chat-sidebar');
        this.element.remove();
    }
}
