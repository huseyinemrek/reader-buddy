// The sidebars and modals of the reader: Contents (with Search), Settings, Notes, Bookmark, Page Jump, and Confirm.
import { h, icon } from './ui.js';
import { t, locale } from '../frontend/src/i18n/index.js';
import { keyOf, pageOf } from './view.js';
import { noteCard } from './note-card.js';

const start = element => ({ block: keyOf(element), char: 0 });

function timeAgo(time) {
    if (!time) return '';
    const minutes = Math.round((Date.now() - time) / 60000);
    if (minutes < 1) return t('time.now');
    if (minutes < 60) return t('time.minutes', { count: minutes });
    const hours = Math.round(minutes / 60);
    if (hours < 24) return t('time.hours', { count: hours });
    const days = Math.round(hours / 24);
    return days < 31 ? t('time.days', { count: days }) : new Date(time).toLocaleDateString(locale());
}

/** Accessible site confirmation modal; resolves to true if confirmed, false otherwise. */
export function askConfirm({ title, message = '', confirmLabel = t('common.save'), danger = false }) {
    return new Promise(resolve => {
        let done = false;
        const finish = answer => { if (done) return; done = true; dialog.close(); resolve(answer); };
        const dialog = h('dialog', {
            class: 'modal-overlay reader-modal confirm-modal', 'aria-label': title,
            onclick: event => { if (event.target === dialog) finish(false); },
            oncancel: event => { event.preventDefault(); finish(false); },
            onclose: () => { dialog.remove(); if (!done) { done = true; resolve(false); } }
        }, h('div', { class: 'glass-panel modal-card' },
            h('h2', {}, title),
            message && h('p', {}, message),
            h('div', { class: 'confirm-actions' },
                h('button', { type: 'button', class: 'mode-btn', onclick: () => finish(false) }, t('common.cancel')),
                h('button', { type: 'button', class: `jump-submit-btn${danger ? ' is-danger' : ''}`, onclick: () => finish(true) }, confirmLabel))));
        document.body.append(dialog);
        dialog.showModal();
    });
}

function openModal(titleText, iconName, body, extraCard = '') {
    const dialog = h('dialog', {
        class: 'modal-overlay reader-modal', 'aria-label': titleText,
        onclick: event => { if (event.target === dialog) dialog.close(); },
        onclose: () => dialog.remove()
    }, h('div', { class: `glass-panel modal-card ${extraCard}`.trim() },
        h('div', { class: 'modal-header' },
            h('div', { class: 'modal-title' }, iconName && icon(iconName), h('h2', {}, titleText)),
            h('button', { type: 'button', class: 'close-btn', title: t('common.close'), 'aria-label': t('common.close'), onclick: () => dialog.close() }, icon('close'))),
        h('div', { class: 'modal-body' }, body)));
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
}

/** Slides a sidebar in and out; when it closes, the keys go back to the book. */
function sliding(sidebar, reader) {
    sidebar.inert = true;
    const isOpen = () => sidebar.classList.contains('open');
    const show = shown => {
        if (isOpen() === shown) return;
        sidebar.classList.toggle('open', shown);
        sidebar.setAttribute('aria-hidden', String(!shown));
        sidebar.inert = !shown;
    };
    return {
        open: () => show(true),
        close: () => { if (!isOpen()) return; const typing = sidebar.contains(document.activeElement); show(false); if (typing) reader.view.screen.focus({ preventScroll: true }); },
        isOpen
    };
}

/** Left slide-in Contents sidebar with embedded Book Search. */
export function createTocSidebar(reader) {
    const list = h('ul', { class: 'contents toc-list' });
    const empty = h('p', { class: 'toc-empty', hidden: true });
    const content = h('div', { class: 'toc-content' }, reader.search.list, list, empty);
    let items = [], activeIndex = -1;

    const sidebar = h('aside', { class: 'glass-panel sidebar toc-sidebar', 'aria-label': t('reader.toc'), 'aria-hidden': 'true' },
        h('div', { class: 'sidebar-header' },
            h('h2', {}, t('reader.toc')),
            h('button', { type: 'button', class: 'close-btn', title: t('common.close'), 'aria-label': t('common.close'), onclick: () => close() }, icon('close'))),
        reader.search.box,
        reader.search.status,
        content);

    reader.search.onToggle = searching => {
        list.hidden = searching || !items.length;
        empty.hidden = searching || items.length > 0;
    };

    function fill() {
        const { view, contents, pages } = reader;
        items = contents.map(({ title, level, index }) => {
            const btn = h('button', {
                type: 'button', class: 'toc-item', style: `padding-inline-start: ${Math.max(12, level * 14)}px`,
                onclick: () => { close(); reader.go(start(view.blocks[index]), { remember: true, fromContents: true }); }
            }, h('span', {}, title), pages > 0 && h('small', {}, String(pageOf(view.blocks[index]))));
            return { index, btn, li: h('li', {}, btn) };
        });
        list.replaceChildren(...items.map(item => item.li));
        empty.textContent = t(pages > 0 ? 'app.pdfNoToc' : 'app.noToc');
        const searching = Boolean(reader.search.typed);
        list.hidden = searching || !items.length;
        empty.hidden = searching || items.length > 0;
        activeIndex = -1;
    }

    function updateActive(blockIndex) {
        if (!items.length) return;
        let active = -1;
        for (let i = 0; i < items.length; i += 1) {
            if (items[i].index <= blockIndex) active = i;
        }
        if (active === activeIndex) return;
        if (activeIndex >= 0) { items[activeIndex].btn.classList.remove('active'); items[activeIndex].btn.removeAttribute('aria-current'); }
        activeIndex = active;
        if (active >= 0) { items[active].btn.classList.add('active'); items[active].btn.setAttribute('aria-current', 'location'); }
    }

    const { open: slideIn, close, isOpen } = sliding(sidebar, reader);
    const open = () => {
        slideIn();
        if (activeIndex < 0 || list.hidden) return;
        const btn = items[activeIndex].btn, top = btn.offsetTop, bottom = top + btn.offsetHeight;
        if (top < content.scrollTop) content.scrollTop = Math.max(0, top - 16);
        else if (bottom > content.scrollTop + content.clientHeight) content.scrollTop = bottom - content.clientHeight + 16;
    };
    return { element: sidebar, open, close, isOpen, fill, updateActive };
}

/** Right slide-in Settings sidebar. */
export function createSettingsSidebar(reader) {
    const bodySlot = h('div', { class: 'settings-body-slot' });
    let contentEl = null;
    const sidebar = h('aside', { class: 'glass-panel sidebar settings-sidebar', 'aria-label': t('settings.title'), 'aria-hidden': 'true' },
        h('div', { class: 'sidebar-header' },
            h('h2', {}, t('settings.title')),
            h('button', { type: 'button', class: 'close-btn', title: t('common.close'), 'aria-label': t('common.close'), onclick: () => close() }, icon('close'))),
        bodySlot);

    function mount(content) { contentEl = content; bodySlot.replaceChildren(content); }
    const { open: slideIn, close: slideOut, isOpen } = sliding(sidebar, reader);
    const open = () => { contentEl?.sync?.(); slideIn(); };
    const close = () => { contentEl?.closePickers?.(); slideOut(); };
    return { element: sidebar, mount, open, close, isOpen, sync: () => contentEl?.sync?.(), openOcr: () => { open(); contentEl?.openOcr?.(); } };
}

/** Book notes modal. */
export function showNotes(reader, { edit = false } = {}) {
    const { view, notes } = reader;
    const box = h('div', { class: 'notes' }), empty = () => h('p', { class: 'book-notes-muted' }, t('notes.empty'));
    const card = note => noteCard(note, {
        onopen: () => { dialog.close(); reader.go(view.resolve(note.place, note.quote), { flash: true, remember: true }); },
        ongone: () => { notes.splice(notes.indexOf(note), 1); reader.drawNotes(); if (!notes.length) box.replaceChildren(empty()); }
    });
    box.replaceChildren(...(notes.length ? notes.map(card) : [empty()]));
    const dialog = openModal(t('notes.title'), 'note', box, 'book-notes-card');
    if (edit) box.querySelector('textarea')?.focus();
}

/** Bookmark & account position modal. */
export function showBookmark(reader) {
    const { view, mark, keeper } = reader;
    const describePlace = place => {
        if (!place) return '';
        const element = view.find(place);
        if (!element) return '';
        const page = reader.pages && pageOf(element);
        if (page > 0) return t('common.page', { page });
        const idx = view.indexes.get(keyOf(element));
        return reader.contents.findLast(entry => entry.index <= idx)?.title || '';
    };
    const describeWho = deviceInfo => !deviceInfo ? '' : deviceInfo.id === keeper.device.id ? t('device.thisDevice') : deviceInfo.name || t('device.another');

    const placeBtn = h('button', { type: 'button', class: 'upload-btn bookmark-place-btn', onclick: () => { dialog.close(); reader.pickMark(); } }, icon('mark'), ' ', t('bookmark.placeBtn'));

    let currentSection = null;
    if (mark) {
        const element = view.find(mark);
        const raw = mark.excerpt || element?.textContent.slice(mark.char || 0, mark.length ? mark.char + mark.length : undefined).trim() || '';
        const excerpt = `“${raw.length > 200 ? `${raw.slice(0, 200)}…` : raw}”`;
        const meta = [describePlace(mark), [describeWho(mark.device), timeAgo(mark.createdAt)].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
        currentSection = h('section', { class: 'bookmark-entry' },
            h('h3', {}, t('bookmark.currentHeading')),
            h('blockquote', { class: 'bookmark-excerpt' }, excerpt),
            meta && h('p', { class: 'bookmark-meta' }, meta),
            h('div', { class: 'bookmark-actions' },
                h('button', { type: 'button', class: 'mode-btn', onclick: () => { dialog.close(); reader.go(mark, { flash: true, remember: true }); } }, icon('go'), ' ', t('bookmark.goToBookmark')),
                h('button', { type: 'button', class: 'mode-btn danger-btn', onclick: async () => {
                    if (!await askConfirm({ title: t('bookmark.remove'), message: t('app.bookmarkRemoveConfirm'), confirmLabel: t('bookmark.remove'), danger: true })) return;
                    dialog.close(); reader.setMark(null);
                } }, icon('trash'), ' ', t('bookmark.remove'))));
    }

    const stored = keeper.stored;
    const storedMeta = stored?.place
        ? [[describeWho(stored.device), timeAgo(stored.updated)].filter(Boolean).join(', '), describePlace(stored.place)].filter(Boolean).join(' · ')
        : t('app.noStoredPosition');
    const samePlace = stored?.place && reader.place && stored.place.block === reader.place.block && Math.abs((stored.place.char || 0) - (reader.place.char || 0)) < 10;
    const savedSection = h('section', { class: 'bookmark-entry' },
        h('h3', {}, t('bookmark.savedHeading')),
        h('p', { class: 'bookmark-meta' }, storedMeta),
        stored?.place && !samePlace && h('button', { type: 'button', class: 'mode-btn bookmark-saved-go', onclick: () => { dialog.close(); reader.go(view.resolve(stored.place), { remember: true }); } }, icon('go'), ' ', t('bookmark.goToSaved')));

    const shortcutParts = t('bookmark.shortcut', { key: '§' }).split('§');
    const footer = h('p', { class: 'jump-hint' }, t('bookmark.footerHint'), ' ', shortcutParts[0], h('strong', {}, 'B'), shortcutParts[1] || '');
    const dialog = openModal(t('bookmark.title'), 'mark', h('div', {}, placeBtn, h('p', { class: 'jump-note' }, t('bookmark.placeHint')), currentSection, savedSection, footer), 'bookmark-card');
    placeBtn.focus();
}

/** Page jump modal with synchronized number input and range slider. */
export function showPageJump(reader) {
    const { current, total } = reader.pageInfo();
    const input = h('input', { type: 'number', class: 'page-jump-input', min: '1', max: String(total), step: '1', value: String(current), inputmode: 'numeric', required: true });
    const slider = h('input', { type: 'range', class: 'page-jump-slider', min: '1', max: String(total), step: '1', value: String(current), 'aria-label': t('pageJump.quickSlider') });
    const status = h('p', { class: 'page-jump-status', role: 'status', 'aria-live': 'polite' });

    slider.oninput = () => { input.value = slider.value; status.textContent = ''; };
    input.oninput = () => { if (input.validity.valid) { slider.value = input.value; status.textContent = ''; } };

    const form = h('form', {
        onsubmit: event => {
            event.preventDefault();
            const target = Number(input.value);
            if (!Number.isInteger(target) || target < 1 || target > total) { status.textContent = t('app.pagesInLayout', { total }); return; }
            dialog.close();
            reader.goToPage(target);
        }
    },
        h('p', { class: 'jump-info' }, t('pageJump.prompt')),
        h('p', { class: 'jump-note' }, t('pageJump.epubNote')),
        h('label', { class: 'jump-field-label' }, t('pageJump.pageNumber')),
        h('div', { class: 'jump-input-row' }, input, h('span', { class: 'jump-total-text' }, `/ ${total}`), h('button', { type: 'submit', class: 'jump-submit-btn' }, t('pageJump.go'))),
        status,
        h('div', { class: 'jump-slider-row' }, h('label', { class: 'jump-field-label' }, t('pageJump.quickSlider')), slider),
        h('p', { class: 'jump-hint' }, t('pageJump.shortcutHint')));

    const dialog = openModal(t('pageJump.title'), 'hash', form);
    input.focus();
    input.select();
}
