// How books look on this device. A phone, a tablet and a computer begin with sizes of their own; what the reader changes
// stays in this browser.
import { h, icon, kept, toast } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';
import { mountOcr } from './ocr.js';

const THEMES = [
    ['original', 'settings.themeOriginal', { original: true }, 'linear-gradient(135deg, #a1c4fd, #c2e9fb)', '#333', '#a1c4fd'],
    ['dark', 'settings.themeDark', { side: '#181818', page: '#333333', ink: '#cca922', original: false }, '#181818', '#cca922', '#333'],
    ['light', 'settings.themeLight', { side: '#e0e0e0', page: '#f9f9f9', ink: '#222222', original: false }, '#f4f4f4', '#333', '#ddd'],
    ['sepia', 'settings.themeSepia', { side: '#e4dcc8', page: '#f4ecd8', ink: '#5b4636', original: false }, '#f4ecd8', '#5b4636', '#e4dcc8'],
    ['oled', 'settings.themeOled', { side: '#000000', page: '#0a0a0a', ink: '#d1d1d1', original: false }, '#000000', '#d1d1d1', '#222']
];
const FONTS = {
    book: ['settings.fontOriginal', 'Georgia, "Liberation Serif", serif'],
    Inter: ['settings.fontInter', "'Inter', 'Noto Sans', sans-serif"],
    Outfit: ['settings.fontOutfit', "'Outfit', 'Noto Sans', sans-serif"],
    Lora: ['settings.fontLora', "'Lora', 'Noto Serif', serif"],
    system: ['settings.fontSystem', 'system-ui, -apple-system, sans-serif']
};
const WEB_FONTS = 'https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Lora:ital,wght@0,400;0,600;1,400&family=Outfit:wght@400;600&display=swap';
const COLORS = [
    ['side', 'settings.bgOuter', ['#000000', '#121817', '#181818', '#1f242c', '#2b251f', '#d8d2c5', '#e4dcc8', '#e5e7eb']],
    ['page', 'settings.bgPage', ['#0a0a0a', '#161b1a', '#242424', '#333333', '#f4ecd8', '#f7f3e8', '#faf9f5', '#ffffff']],
    ['ink', 'settings.textColor', ['#d1d1d1', '#eae6dc', '#cca922', '#8ac1b3', '#5b4636', '#333333', '#1f2937', '#111111']]
];
const normalizeHex = (raw, allowShort = false) => {
    const clean = String(raw || '').trim().replace(/^#/u, '');
    if (/^[0-9a-f]{6}$/iu.test(clean)) return `#${clean.toLowerCase()}`;
    if (allowShort && /^[0-9a-f]{3}$/iu.test(clean)) return `#${clean.replace(/./gu, c => c + c).toLowerCase()}`;
    return null;
};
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

const isThemeActive = ([id, , values]) => id === 'original' ? Boolean(settings.original) : !settings.original && settings.side === values.side && settings.page === values.page && settings.ink === values.ink;

/** The circular theme presets; also used by the library screen. */
export function themes(changed) {
    return h('div', { class: 'setting-group' },
        h('label', {}, t('settings.themePresets')),
        h('div', { class: 'theme-presets' }, THEMES.map(entry => {
            const [id, labelKey, values, bg, color, border] = entry, active = isThemeActive(entry);
            return h('button', {
                type: 'button', class: `theme-btn${active ? ' active' : ''}`, 'data-theme': id,
                title: t(labelKey), 'aria-label': t(labelKey), 'aria-pressed': String(active),
                style: `background: ${bg}; color: ${color}; border-color: ${border}`,
                onclick: () => changed(values)
            }, id === 'original' ? icon('book') : null);
        })));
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
    const themeGroup = themes(values => { changed(values); sync(); });
    const themeButtons = THEMES.map((entry, i) => [entry, themeGroup.querySelectorAll('.theme-btn')[i]]);
    const syncThemes = () => {
        for (const [entry, btn] of themeButtons) setPressed(btn, isThemeActive(entry));
    };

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
    const closeColorTrays = (except = null) => {
        for (const [key, ctrl] of Object.entries(colorControls)) {
            if (key !== except) ctrl.setOpen(false);
        }
    };
    const colorGroups = COLORS.map(([name, labelKey, swatches]) => {
        const label = t(labelKey);
        const dot = h('span', { class: 'color-trigger-dot', 'aria-hidden': 'true' });
        const hexText = h('span', { class: 'color-trigger-hex' });
        const trigger = h('button', {
            type: 'button', class: 'color-trigger', 'aria-label': label, 'aria-expanded': 'false',
            onclick: () => {
                const open = tray.hidden;
                closeColorTrays(open ? name : null);
                setOpen(open);
            }
        }, dot, hexText, icon('under'));

        const pickerHost = h('div', { class: 'color-canvas-host' });
        let picker = null;
        const preview = h('span', { class: 'color-hex-preview', 'aria-hidden': 'true' });
        const hexInput = h('input', {
            type: 'text', class: 'color-hex-input', 'aria-label': `${label} · ${t('settings.hexCode')}`,
            maxlength: '7', spellcheck: 'false', autocomplete: 'off',
            oninput: event => {
                const parsed = normalizeHex(event.target.value, false);
                if (parsed) applyColor(parsed, { fromInput: true });
            },
            onchange: event => {
                const parsed = normalizeHex(event.target.value, true);
                if (parsed) applyColor(parsed);
                else hexInput.value = settings[name].toUpperCase();
            },
            onblur: () => { hexInput.value = settings[name].toUpperCase(); }
        });
        const eyeBtn = typeof globalThis.EyeDropper === 'function' ? h('button', {
            type: 'button', class: 'color-eyedropper', title: t('settings.pickFromScreen'), 'aria-label': t('settings.pickFromScreen'),
            onclick: async () => {
                try {
                    const { sRGBHex } = await new globalThis.EyeDropper().open();
                    const parsed = normalizeHex(sRGBHex, true);
                    if (parsed) applyColor(parsed);
                } catch { /* User dismissed eyedropper. */ }
            }
        }, icon('pipette')) : null;
        const swatchBtns = swatches.map(hex => h('button', {
            type: 'button', class: 'color-swatch', 'data-hex': hex, title: hex.toUpperCase(), 'aria-label': `${label} ${hex.toUpperCase()}`,
            style: `background: ${hex}`, onclick: () => applyColor(hex)
        }));
        const tray = h('div', { class: 'color-tray', hidden: true },
            pickerHost,
            h('div', { class: 'color-hex-row' }, preview, hexInput, eyeBtn),
            h('div', { class: 'color-swatches' }, swatchBtns));

        let shownHex = '';
        const render = (hex, { fromPicker = false, fromInput = false } = {}) => {
            const lower = hex.toLowerCase(), upper = lower.toUpperCase();
            if (shownHex === lower && fromPicker && fromInput) return;
            if (shownHex !== lower) {
                shownHex = lower;
                dot.style.background = lower;
                preview.style.background = lower;
                hexText.textContent = upper;
                for (const btn of swatchBtns) {
                    const active = btn.dataset.hex === lower;
                    btn.classList.toggle('active', active);
                    btn.setAttribute('aria-pressed', String(active));
                }
            }
            if (!fromInput && document.activeElement !== hexInput && hexInput.value !== upper) hexInput.value = upper;
            if (!fromPicker && picker && picker.color?.toLowerCase() !== lower) picker.color = lower;
        };
        const applyColor = (hex, opts = {}) => {
            const lower = hex.toLowerCase();
            if (settings[name].toLowerCase() === lower && (name === 'side' || !settings.original)) { render(lower, opts); return; }
            changed({ [name]: lower, ...(name === 'side' ? {} : { original: false }) });
            render(lower, opts);
            syncThemes();
        };
        const setOpen = open => {
            if (!open && tray.hidden) return;
            if (open && !picker) {
                picker = document.createElement('hex-color-picker');
                picker.className = 'reader-color-picker';
                picker.color = settings[name];
                picker.addEventListener('color-changed', event => {
                    const parsed = normalizeHex(event.detail?.value, true);
                    if (parsed) applyColor(parsed, { fromPicker: true });
                });
                pickerHost.append(picker);
            }
            tray.hidden = !open;
            trigger.classList.toggle('open', open);
            trigger.setAttribute('aria-expanded', String(open));
            if (open && picker) picker.color = settings[name];
        };

        colorControls[name] = { render, setOpen };
        return h('div', { class: 'setting-group color-setting-group' },
            h('div', { class: 'color-field-row' }, h('span', { class: 'color-field-label' }, label), trigger),
            tray);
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
        if (printed) {
            colorControls.page.setOpen(false);
            colorControls.ink.setOpen(false);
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
    box.closePickers = () => closeColorTrays();
    box.openOcr = () => { if (ocrDetails) { ocrDetails.open = true; ocrDetails.scrollIntoView({ block: 'nearest' }); } };
    return box;
}
