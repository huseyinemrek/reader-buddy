// How books look on this device. A phone, a tablet and a computer begin with sizes of their own; what the reader changes
// stays in this browser.
import { h, icon, kept, toast, api } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';
import { mountOcr } from './ocr.js';
import { openColorStudio, normalizeHex } from './color-studio.js';

const PRESET_SLOT_COUNT = 4;
const CUSTOM_SLOT_INDEX = 4;
const THEME_SLOT_COUNT = 5;
const THEME_SLOTS_KEY = 'look.themes';
const DEFAULT_SLOTS = [
    { id: 'dark', labelKey: 'settings.themeDark', side: '#181818', page: '#333333', ink: '#cca922' },
    { id: 'light', labelKey: 'settings.themeLight', side: '#e0e0e0', page: '#f9f9f9', ink: '#222222' },
    { id: 'sepia', labelKey: 'settings.themeSepia', side: '#e4dcc8', page: '#f4ecd8', ink: '#5b4636' },
    { id: 'oled', labelKey: 'settings.themeOled', side: '#000000', page: '#0a0a0a', ink: '#d1d1d1' }
];
const sanitizeThemeColor = slot => {
    if (!slot || typeof slot !== 'object') return null;
    const side = normalizeHex(slot.side, true), page = normalizeHex(slot.page, true), ink = normalizeHex(slot.ink, true);
    return side && page && ink ? { side, page, ink } : null;
};
const sanitizeSlots = raw => {
    if (!Array.isArray(raw) || (raw.length !== THEME_SLOT_COUNT && raw.length !== PRESET_SLOT_COUNT)) return Array(THEME_SLOT_COUNT).fill(null);
    const out = raw.map(sanitizeThemeColor);
    while (out.length < THEME_SLOT_COUNT) out.push(null);
    return out;
};
const sanitizeStoredThemes = raw => Array.isArray(raw)
    ? { slots: sanitizeSlots(raw), previousCustom: null }
    : raw && typeof raw === 'object'
        ? { slots: sanitizeSlots(raw.slots), previousCustom: sanitizeThemeColor(raw.previousCustom) }
        : { slots: Array(THEME_SLOT_COUNT).fill(null), previousCustom: null };

let { slots: customSlots, previousCustom } = sanitizeStoredThemes(kept.get(THEME_SLOTS_KEY, null));
const slotListeners = new Set();
const notifySlots = () => { for (const fn of slotListeners) fn(); };
const sameTheme = (a, b) => Boolean(a && b) && a.side.toLowerCase() === b.side.toLowerCase() && a.page.toLowerCase() === b.page.toLowerCase() && a.ink.toLowerCase() === b.ink.toLowerCase();

export function resolvedThemeSlots() {
    const presets = DEFAULT_SLOTS.map((base, index) => {
        const own = customSlots[index];
        return own
            ? { index, id: `slot-${index + 1}`, preset: true, custom: true, empty: false, label: t('settings.themeSlotCustom', { slot: index + 1 }), ...own }
            : { index, id: base.id, preset: true, custom: false, empty: false, label: t(base.labelKey), side: base.side, page: base.page, ink: base.ink };
    });
    const ownCustom = customSlots[CUSTOM_SLOT_INDEX];
    return [
        ...presets,
        ownCustom
            ? { index: CUSTOM_SLOT_INDEX, id: 'custom', preset: false, custom: true, empty: false, label: t('settings.themeCustom'), ...ownCustom }
            : { index: CUSTOM_SLOT_INDEX, id: 'custom', preset: false, custom: false, empty: true, label: t('settings.themeCustomEmpty'), side: null, page: null, ink: null }
    ];
}

export function getPreviousCustomTheme() { return previousCustom ? { ...previousCustom } : null; }

function persistThemes(nextSlots, nextPrevious = previousCustom) {
    customSlots = sanitizeSlots(nextSlots);
    previousCustom = sanitizeThemeColor(nextPrevious);
    const payload = { slots: customSlots, previousCustom };
    kept.set(THEME_SLOTS_KEY, payload);
    notifySlots();
    api('/themes', { method: 'PUT', body: payload }).catch(() => { /* Kept locally if offline. */ });
}

export async function saveThemeSlot(index, { side, page, ink }, { askConfirm, onApply } = {}) {
    if (index < 0 || index >= THEME_SLOT_COUNT) return false;
    const nextColor = sanitizeThemeColor({ side, page, ink });
    if (!nextColor) return false;

    if (index < PRESET_SLOT_COUNT) {
        const current = resolvedThemeSlots()[index];
        if (askConfirm) {
            const ok = await askConfirm({
                title: t('settings.presetOverwriteTitle'),
                message: t('settings.presetOverwriteConfirm', { name: current.label }),
                confirmLabel: t('settings.themeOverwriteAction')
            });
            if (!ok) return false;
        }
        const next = [...customSlots];
        next[index] = nextColor;
        persistThemes(next);
        toast(t('settings.themeSlotSaved', { slot: index + 1 }));
        return true;
    }

    const existingCustom = customSlots[CUSTOM_SLOT_INDEX];
    if (existingCustom && sameTheme(existingCustom, nextColor)) {
        toast(t('settings.customThemeSaved'));
        return true;
    }
    if (existingCustom && askConfirm) {
        const ok = await askConfirm({
            title: t('settings.customOverwriteTitle'),
            message: t('settings.customOverwriteConfirm'),
            confirmLabel: t('settings.themeOverwriteAction')
        });
        if (!ok) return false;
    }
    const next = [...customSlots];
    next[CUSTOM_SLOT_INDEX] = nextColor;
    const nextPrev = existingCustom || previousCustom;
    persistThemes(next, nextPrev);
    if (existingCustom) {
        toast(t('settings.customThemeUpdated'), [t('settings.restorePreviousCustomShort'), () => {
            const restored = restorePreviousCustomTheme();
            if (restored && onApply) onApply(restored);
        }]);
    } else {
        toast(t('settings.customThemeSaved'));
    }
    return true;
}

export function restorePreviousCustomTheme() {
    if (!previousCustom) return null;
    const restored = { ...previousCustom };
    const displaced = customSlots[CUSTOM_SLOT_INDEX];
    const next = [...customSlots];
    next[CUSTOM_SLOT_INDEX] = restored;
    persistThemes(next, displaced || null);
    toast(t('settings.customThemeRestored'));
    return restored;
}

export function resetThemeSlots() {
    const next = [...customSlots];
    for (let i = 0; i < PRESET_SLOT_COUNT; i += 1) next[i] = null;
    persistThemes(next);
    toast(t('settings.themeSlotsReset'));
}

function syncSlotsFromServer(signal) {
    api('/themes', { signal }).then(data => {
        if (!data?.slots) return;
        const remote = sanitizeStoredThemes(data);
        if (JSON.stringify(remote) !== JSON.stringify({ slots: customSlots, previousCustom })) {
            customSlots = remote.slots;
            previousCustom = remote.previousCustom;
            kept.set(THEME_SLOTS_KEY, remote);
            notifySlots();
        }
    }).catch(() => { /* Keep local cache offline. */ });
}
const FONTS = {
    book: ['settings.fontOriginal', 'Georgia, "Liberation Serif", serif'],
    Inter: ['settings.fontInter', "'Inter', 'Noto Sans', sans-serif"],
    Outfit: ['settings.fontOutfit', "'Outfit', 'Noto Sans', sans-serif"],
    Lora: ['settings.fontLora', "'Lora', 'Noto Serif', serif"],
    monoBold: ['settings.fontMonoBold', "'Atkinson Hyperlegible Mono', ui-monospace, 'Cascadia Mono', 'Roboto Mono', monospace"],
    system: ['settings.fontSystem', 'system-ui, -apple-system, sans-serif']
};
const WEB_FONTS = 'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Mono:ital,wght@0,700;0,800;1,700;1,800&family=Inter:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Lora:ital,wght@0,400;0,600;1,400&family=Outfit:wght@400;600&display=swap';
const COLORS = [['side', 'settings.bgOuter'], ['page', 'settings.bgPage'], ['ink', 'settings.textColor']];
const SLIDERS = [
    ['size', 'settings.fontSize', 14, 48, 1, 'px'],
    ['line', 'settings.lineHeight', 1, 3, 0.1, ''],
    ['width', 'settings.pageWidth', 500, 1600, 50, 'px'],
    ['padding', 'settings.sidePadding', 0, 200, 10, 'px'],
    ['paragraph', 'settings.paragraphSpacing', 0, 5, 0.1, 'em']
];
const PDF_VIEWS = { text: 'settings.pdfViewTextOnly', right: 'settings.pdfViewTextRight', left: 'settings.pdfViewTextLeft', original: 'settings.pdfViewOriginalOnly' };

const BASE = { side: '#181818', page: '#333333', ink: '#cca922', original: false, font: 'Inter', size: 24, line: 2, width: 900, padding: 80, paragraph: 1.5, align: 'book', mode: 'scroll', pdf: 'right', share: 0.535, sourceShare: 0.3 };
const DEVICES = {
    phone: { size: 17, line: 1.6, width: 700, padding: 20, paragraph: 1, pdf: 'text' },
    tablet: { size: 20, line: 1.8, width: 800, padding: 40, paragraph: 1.2 },
    desktop: {}
};

/** What this browser runs on, by its touch and the short side of its screen. */
export const device = !matchMedia('(pointer: coarse)').matches ? 'desktop' : Math.min(screen.width, screen.height) < 600 ? 'phone' : 'tablet';
const BROWSERS = [[/Edg/u, 'Edge'], [/OPR/u, 'Opera'], [/Firefox|FxiOS/u, 'Firefox'], [/Chrome|CriOS/u, 'Chrome'], [/Safari/u, 'Safari']];
const SYSTEMS = [[/Android/u, 'Android'], [/iPhone|iPad|iPod/u, 'iOS'], [/CrOS/u, 'ChromeOS'], [/Windows/u, 'Windows'], [/Mac OS X/u, 'macOS'], [/Linux/u, 'Linux']];

/** This browser, as the reader's other devices name it. */
export function thisDevice() {
    let id = kept.get('device', '');
    if (!id) kept.set('device', id = Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join(''));
    const ua = navigator.userAgent;
    const parts = [t(`device.${device}`), BROWSERS.find(([test]) => test.test(ua))?.[1], SYSTEMS.find(([test]) => test.test(ua))?.[1]].filter(Boolean);
    return { id, name: parts.join(' · ') };
}

const defaults = () => ({ ...BASE, ...DEVICES[device], ...kept.get('look.defaults', {}) });
export const settings = { ...defaults(), ...kept.get('look.now', {}) };
if (!Object.hasOwn(PDF_VIEWS, settings.pdf)) settings.pdf = 'right';

const isDark = color => { const [r, g, b] = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16)); return 0.3 * r + 0.59 * g + 0.11 * b < 128; };
export function apply() {
    const root = document.documentElement, { font, original } = settings;
    Object.assign(root.dataset, { font, align: settings.align, themeOverride: String(!original), shade: original ? 'light' : isDark(settings.page) ? 'dark' : 'light' });
    const values = { side: settings.side, page: settings.page, ink: settings.ink, font: (FONTS[font] || FONTS.Inter)[1], size: `${settings.size}px`, line: settings.line, width: `${settings.width}px`, padding: `${settings.padding}px`, paragraph: `${settings.paragraph}em` };
    for (const [name, value] of Object.entries(values)) root.style.setProperty(`--${name}`, value);
    if (!document.getElementById('web-fonts')) document.head.append(h('link', { id: 'web-fonts', rel: 'stylesheet', href: WEB_FONTS }));
}
export function change(values) { Object.assign(settings, values); kept.set('look.now', settings); apply(); }

const isSlotActive = slot => !slot.empty && !settings.original && settings.side.toLowerCase() === slot.side && settings.page.toLowerCase() === slot.page && settings.ink.toLowerCase() === slot.ink;

/** The circular theme presets (Original + 4 built-in presets + 1 custom slot with 6th backup theme). */
export function themes(changed, { editable = false, askConfirm, signal } = {}) {
    let picking = false;
    const applyTheme = theme => { changed({ side: theme.side, page: theme.page, ink: theme.ink, original: false }); refresh(); };
    const toggleBtn = editable ? h('button', {
        type: 'button', class: 'theme-save-toggle',
        onclick: () => { picking = !picking; refresh(); }
    }, t('settings.themeSave')) : null;
    const resetBtn = editable ? h('button', {
        type: 'button', class: 'theme-reset-slots',
        onclick: () => { resetThemeSlots(); picking = false; refresh(); }
    }, t('settings.themeResetSlots')) : null;
    const pickBar = editable ? h('div', { class: 'theme-pick-bar', hidden: true },
        h('span', {}, t('settings.themeSavePick')),
        resetBtn) : null;
    const restoreSwatch = editable ? h('span', { class: 'theme-restore-swatch', 'aria-hidden': 'true' }, 'A') : null;
    const restoreBtn = editable ? h('button', {
        type: 'button', class: 'theme-restore-btn', hidden: true,
        onclick: () => {
            const restored = restorePreviousCustomTheme();
            if (restored) applyTheme(restored);
        }
    }, restoreSwatch, icon('undo'), h('span', {}, t('settings.restorePreviousCustom'))) : null;

    const origBtn = h('button', {
        type: 'button', class: 'theme-btn', 'data-theme': 'original',
        title: t('settings.themeOriginal'), 'aria-label': t('settings.themeOriginal'),
        style: 'background: linear-gradient(135deg, #a1c4fd, #c2e9fb); color: #333; border-color: #a1c4fd',
        onclick: () => { picking = false; changed({ original: true }); refresh(); }
    }, icon('book'));

    const slotBtns = Array.from({ length: THEME_SLOT_COUNT }, (_, i) => h('button', {
        type: 'button', class: 'theme-btn theme-slot-btn', 'data-slot': String(i),
        onclick: async () => {
            const slot = resolvedThemeSlots()[i];
            if (picking || slot.empty) {
                const ok = await saveThemeSlot(i, { side: settings.side, page: settings.page, ink: settings.ink }, { askConfirm, onApply: applyTheme });
                if (ok) {
                    if (settings.original) changed({ original: false });
                    picking = false;
                    refresh();
                }
                return;
            }
            applyTheme(slot);
        }
    }));

    const row = h('div', { class: 'theme-presets' }, origBtn, ...slotBtns);
    const group = h('div', { class: 'setting-group theme-presets-group' },
        h('div', { class: 'theme-header-row' }, h('label', {}, t('settings.themePresets')), toggleBtn),
        row,
        pickBar,
        restoreBtn);

    const setPressed = (btn, active) => {
        const flag = String(active);
        if (btn.getAttribute('aria-pressed') !== flag) btn.setAttribute('aria-pressed', flag);
        btn.classList.toggle('active', active);
    };

    function refresh() {
        const slots = resolvedThemeSlots();
        const hasOverriddenPreset = slots.slice(0, PRESET_SLOT_COUNT).some(s => s.custom);
        const prev = getPreviousCustomTheme();
        setPressed(origBtn, Boolean(settings.original));
        row.classList.toggle('is-picking', picking);
        if (toggleBtn) {
            toggleBtn.textContent = t(picking ? 'settings.themeSaveCancel' : 'settings.themeSave');
            toggleBtn.classList.toggle('active', picking);
        }
        if (pickBar) pickBar.hidden = !picking;
        if (resetBtn) resetBtn.hidden = !hasOverriddenPreset;
        if (restoreBtn && restoreSwatch) {
            restoreBtn.hidden = !prev;
            if (prev) {
                restoreSwatch.style.background = prev.page;
                restoreSwatch.style.color = prev.ink;
                restoreSwatch.style.borderColor = prev.side === prev.page ? 'rgba(255, 255, 255, 0.35)' : prev.side;
            }
        }
        slots.forEach((slot, i) => {
            const btn = slotBtns[i];
            const label = picking ? `${t('settings.themeSave')} · ${slot.preset ? i + 1 : t('settings.themeCustom')}` : slot.label;
            if (btn.title !== label) { btn.title = label; btn.setAttribute('aria-label', label); }
            if (btn.dataset.theme !== slot.id) btn.dataset.theme = slot.id;
            btn.classList.toggle('is-custom', slot.custom);
            btn.classList.toggle('is-custom-slot', !slot.preset);
            btn.classList.toggle('is-empty-custom', slot.empty);
            if (slot.empty) {
                btn.style.background = '';
                btn.style.color = '';
                btn.style.borderColor = '';
                if (!btn.querySelector('svg')) btn.replaceChildren(icon('add'));
            } else {
                const border = slot.side === slot.page ? 'rgba(255, 255, 255, 0.28)' : slot.side;
                if (btn.style.background !== slot.page) btn.style.background = slot.page;
                if (btn.style.color !== slot.ink) btn.style.color = slot.ink;
                if (btn.style.borderColor !== border) btn.style.borderColor = border;
                const glyph = picking ? String(i + 1) : 'A';
                if (btn.querySelector('svg') || btn.textContent !== glyph) btn.textContent = glyph;
            }
            setPressed(btn, !picking && isSlotActive(slot));
        });
    }

    refresh();
    group.refresh = refresh;
    group.cancelPick = () => { if (picking) { picking = false; refresh(); } };
    slotListeners.add(refresh);
    signal?.addEventListener('abort', () => slotListeners.delete(refresh), { once: true });
    return group;
}

const formatSlider = (value, step, unit) => `${step < 1 ? Number(value).toFixed(1) : value}${unit}`;

/** Everything about how a book looks, matching the reader's right settings sidebar. */
export function panel(changed, { pdf = false, isPrinted = null, bookId = '', bookTitle = '', getPage = () => 1, pages = 0, linkReturn = null, onOcrReady, onDelete, askConfirm, signal } = {}) {
    const box = h('div', { class: 'settings-content' });
    const deviceInfo = thisDevice();
    let ocrDetails = null, ocrController = null;

    const deviceBox = h('div', { class: 'setting-group device-setting' },
        h('label', {}, icon('display'), ' ', t('settings.thisDevice'), ' ', h('span', { class: 'device-settings-label' }, deviceInfo.name)),
        h('small', { role: 'status' }, t('settings.deviceCookieNote')));

    const setPressed = (btn, active) => {
        const flag = String(active);
        if (btn.getAttribute('aria-pressed') !== flag) btn.setAttribute('aria-pressed', flag);
        btn.classList.toggle('active', active);
    };
    syncSlotsFromServer(signal);
    const themeGroup = themes(values => { changed(values); sync(); }, { editable: true, askConfirm, signal });
    const syncThemes = () => themeGroup.refresh();

    const modeScroll = h('button', { type: 'button', class: 'mode-btn', 'data-mode': 'scroll', onclick: () => { if (settings.mode !== 'scroll') { changed({ mode: 'scroll' }); sync(); } } }, icon('scroll'), ' ', t('settings.modeScroll'));
    const modePaged = h('button', { type: 'button', class: 'mode-btn', 'data-mode': 'paged', onclick: () => { if (settings.mode !== 'paged') { changed({ mode: 'paged' }); sync(); } } }, icon('bookOpen'), ' ', t('settings.modePaged'));
    const modeGroup = h('div', { class: 'setting-group' }, h('label', {}, t('settings.readingMode')), h('div', { class: 'reading-mode-presets' }, modeScroll, modePaged));

    const alignEntries = [
        ['book', 'settings.alignSourceTitle', 'settings.alignSourceAria', t('settings.alignSource')],
        ['left', 'settings.alignLeft', 'settings.alignLeftAria', icon('alignLeft')],
        ['justify', 'settings.alignJustify', 'settings.alignJustifyAria', icon('alignJustify')],
        ['right', 'settings.alignRight', 'settings.alignRightAria', icon('alignRight')]
    ];
    const alignButtons = alignEntries.map(([value, titleKey, ariaKey, label]) =>
        h('button', { type: 'button', class: 'mode-btn', 'data-text-align': value, title: t(titleKey), 'aria-label': t(ariaKey), onclick: () => { changed({ align: value }); sync(); } }, label));
    const alignGroup = h('div', { class: 'setting-group' }, h('label', {}, t('settings.textAlign')), h('div', { class: 'reading-mode-presets' }, alignButtons));

    const pdfSelect = pdf && h('select', { 'aria-label': t('settings.pdfView'), onchange: event => { changed({ pdf: event.target.value }); sync(); } },
        Object.entries(PDF_VIEWS).map(([value, labelKey]) => h('option', { value }, t(labelKey))));
    const pdfSplitterHint = pdf && h('small', {}, t('settings.pdfSplitterHint'));
    const pdfGroup = pdf && h('div', { class: 'setting-group pdf-view-setting' },
        h('label', {}, t('settings.pdfView')), pdfSelect,
        pdfSplitterHint,
        h('small', {}, t('settings.pdfOriginalNote')));

    let pdfTextSection = null;
    if (pdf && bookId) {
        const ocrBody = h('div', { class: 'ocr-body' });
        ocrController = mountOcr(ocrBody, bookId, { getPage, pages, onready: onOcrReady, askConfirm, signal });
        ocrDetails = h('details', { class: 'text-layer-panel', ontoggle: () => { if (ocrDetails.open) ocrController.load(); else ocrController.stop(); } },
            h('summary', {}, t('settings.textLayerSummary')), ocrBody);
        pdfTextSection = h('div', { class: 'setting-group pdf-text-setting' }, h('label', {}, t('settings.pdfText')), ocrDetails);
    }

    const colorControls = {};
    const applyColor = (name, hex) => {
        const lower = hex.toLowerCase();
        if (settings[name].toLowerCase() === lower && (name === 'side' || !settings.original)) { colorControls[name]?.render(lower); return; }
        changed({ [name]: lower, ...(name === 'side' ? {} : { original: false }) });
        colorControls[name]?.render(lower);
        syncThemes();
    };
    const STUDIO_LABELS = { side: 'colorStudio.tabSide', page: 'colorStudio.tabPage', ink: 'colorStudio.tabInk' };
    const openStudioFor = name => {
        const printed = Boolean(pdf && (isPrinted ? isPrinted() : settings.pdf === 'original'));
        const slots = (printed ? COLORS.slice(0, 1) : COLORS).map(([key]) => ({ name: key, label: t(STUDIO_LABELS[key]) }));
        openColorStudio({
            slots,
            activeSlot: printed ? 'side' : name,
            getColor: key => settings[key],
            onPick: (key, hex) => applyColor(key, hex),
            getPreviewColors: () => ({ side: settings.side, page: settings.page, ink: settings.ink }),
            themeSlots: printed ? null : {
                list: resolvedThemeSlots,
                previous: getPreviousCustomTheme,
                save: async index => {
                    const ok = await saveThemeSlot(index, { side: settings.side, page: settings.page, ink: settings.ink }, {
                        askConfirm,
                        onApply: theme => { changed({ ...theme, original: false }); sync(); }
                    });
                    if (ok && settings.original) changed({ original: false });
                    if (ok) sync();
                    return ok;
                },
                restorePrevious: () => {
                    const restored = restorePreviousCustomTheme();
                    if (restored) { changed({ ...restored, original: false }); sync(); }
                    return restored;
                }
            }
        });
    };
    const colorGroups = COLORS.map(([name, labelKey]) => {
        const label = t(labelKey);
        const dot = h('span', { class: 'color-trigger-dot', 'aria-hidden': 'true' });
        const hexText = h('span', { class: 'color-trigger-hex' });
        const trigger = h('button', {
            type: 'button', class: 'color-trigger', 'aria-label': label,
            onclick: () => openStudioFor(name)
        }, dot, hexText, icon('next'));

        let shownHex = '';
        const render = hex => {
            const lower = hex.toLowerCase();
            if (shownHex === lower) return;
            shownHex = lower;
            dot.style.background = lower;
            hexText.textContent = lower.toUpperCase();
        };

        colorControls[name] = { render };
        return h('div', { class: 'setting-group color-setting-group' },
            h('div', { class: 'color-field-row' }, h('span', { class: 'color-field-label' }, label), trigger));
    });

    const fontSelect = h('select', { 'aria-label': t('settings.fontFamily'), onchange: event => changed({ font: event.target.value }) },
        Object.entries(FONTS).map(([value, [labelKey]]) => h('option', { value }, t(labelKey))));
    const fontGroup = h('div', { class: 'setting-group' }, h('label', {}, t('settings.fontFamily')), fontSelect);

    const sliderControls = {};
    const sliderGroups = SLIDERS.map(([name, labelKey, min, max, step, unit]) => {
        const out = h('span', { class: 'slider-val' }), labelText = t(labelKey);
        const input = h('input', {
            type: 'range', 'aria-label': labelText.replace(/:$/u, ''), min: String(min), max: String(max), step: String(step), value: String(settings[name]),
            oninput: event => { const value = Number(event.target.value); out.textContent = formatSlider(value, step, unit); changed({ [name]: value }); }
        });
        sliderControls[name] = { input, out, step, unit };
        return h('div', { class: 'setting-group' }, h('label', { class: 'slider-label' }, labelText, ' ', out), input);
    });

    const saveDefaults = async () => {
        const ok = askConfirm ? await askConfirm({ title: t('settings.saveDefaults'), message: t('app.saveDefaultsConfirm'), confirmLabel: t('common.save') }) : true;
        if (!ok) return;
        kept.set('look.defaults', settings);
        toast(t('app.defaultsSaved'));
    };
    const resetDefaults = async () => {
        const ok = askConfirm ? await askConfirm({ title: t('settings.resetDefaults'), message: t('app.resetConfirm'), confirmLabel: t('settings.resetDefaults') }) : true;
        if (!ok) return;
        const { mode } = settings;
        changed({ ...defaults(), mode });
        sync();
    };
    const deleteBook = async () => {
        if (!onDelete) return;
        const ok = askConfirm ? await askConfirm({ title: t('settings.deleteBook'), message: t('app.deleteConfirm', { title: bookTitle }), confirmLabel: t('common.delete'), danger: true }) : true;
        if (ok) onDelete();
    };

    const actionButtons = [
        h('button', { type: 'button', class: 'settings-action settings-save', onclick: saveDefaults }, icon('save'), h('span', {}, t('app.saveDefaults', { device: t(`device.${device}`) }))),
        h('button', { type: 'button', class: 'settings-action settings-reset', onclick: resetDefaults }, icon('undo'), h('span', {}, t('settings.resetDefaults'))),
        onDelete && h('button', { type: 'button', class: 'settings-action settings-delete', onclick: deleteBook }, icon('trash'), h('span', {}, t('settings.deleteBook')))
    ];

    const hrThemes = h('hr'), hrColors = h('hr'), hrFonts = h('hr'), hrActions = h('hr');
    const textOnly = [themeGroup, hrThemes, modeGroup, alignGroup, colorGroups[1], colorGroups[2], hrFonts, fontGroup, ...sliderGroups];
    box.append(...[linkReturn, deviceBox, themeGroup, hrThemes, modeGroup, alignGroup, pdfGroup, pdfTextSection, hrColors, ...colorGroups, hrFonts, fontGroup, ...sliderGroups, hrActions, ...actionButtons].filter(Boolean));

    function sync() {
        const printed = Boolean(pdf && (isPrinted ? isPrinted() : settings.pdf === 'original'));
        for (const el of textOnly) if (el.hidden !== printed) el.hidden = printed;
        if (pdfSplitterHint) {
            const hideSplit = printed || (settings.pdf !== 'left' && settings.pdf !== 'right');
            if (pdfSplitterHint.hidden !== hideSplit) pdfSplitterHint.hidden = hideSplit;
        }
        syncThemes();
        setPressed(modeScroll, settings.mode !== 'paged');
        setPressed(modePaged, settings.mode === 'paged');
        for (const btn of alignButtons) setPressed(btn, btn.dataset.textAlign === settings.align);
        if (pdfSelect && pdfSelect.value !== settings.pdf) pdfSelect.value = settings.pdf;
        for (const [name, ctrl] of Object.entries(colorControls)) ctrl.render(settings[name]);
        if (fontSelect.value !== settings.font) fontSelect.value = settings.font;
        for (const [name, { input, out, step, unit }] of Object.entries(sliderControls)) {
            const value = String(settings[name]), label = formatSlider(settings[name], step, unit);
            if (input.value !== value) input.value = value;
            if (out.textContent !== label) out.textContent = label;
        }
    }
    sync();
    box.sync = sync;
    box.openOcr = () => { if (ocrDetails) { ocrDetails.open = true; ocrDetails.scrollIntoView({ block: 'nearest' }); } };
    return box;
}
