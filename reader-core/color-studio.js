// Spacious color studio modal: saturation/hue canvas, HEX/HSB/RGB fields, 10 saved-color slots, and color scheme generator.
import { h, icon, kept } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';

const MAX_SAVED = 10;
const SAVED_KEY = 'look.savedColors';
const SCHEME_KEY = 'look.colorScheme';
const SCHEMES = [
    ['complementary', 'colorStudio.schemeComplementary'],
    ['split', 'colorStudio.schemeSplit'],
    ['monochromatic', 'colorStudio.schemeMonochromatic'],
    ['triadic', 'colorStudio.schemeTriadic'],
    ['tetradic', 'colorStudio.schemeTetradic'],
    ['analogous', 'colorStudio.schemeAnalogous'],
    ['shades', 'colorStudio.schemeShades'],
    ['tints', 'colorStudio.schemeTints'],
    ['tones', 'colorStudio.schemeTones'],
    ['none', 'colorStudio.schemeNone']
];

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const mod = (n, m) => ((n % m) + m) % m;

export function normalizeHex(raw, allowShort = false) {
    const clean = String(raw || '').trim().replace(/^#/u, '');
    if (/^[0-9a-f]{6}$/iu.test(clean)) return `#${clean.toLowerCase()}`;
    if (allowShort && /^[0-9a-f]{3}$/iu.test(clean)) return `#${clean.replace(/./gu, c => c + c).toLowerCase()}`;
    return null;
}

function hexToRgb(hex) {
    const clean = normalizeHex(hex, true) || '#181818';
    const num = parseInt(clean.slice(1), 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}

function rgbToHsb(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
        else if (max === g) h = ((b - r) / d + 2) * 60;
        else h = ((r - g) / d + 4) * 60;
    }
    return [Math.round(h * 10) / 10, Math.round((max ? (d / max) * 100 : 0) * 10) / 10, Math.round(max * 1000) / 10];
}

function hsbToHex(h, s, b) {
    h = mod(h, 360); s = clamp(s, 0, 100) / 100; b = clamp(b, 0, 100) / 100;
    const c = b * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = b - c;
    let [r, g, bl] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return rgbToHex((r + m) * 255, (g + m) * 255, (bl + m) * 255);
}

function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    let h = 0, s = 0;
    if (d) {
        s = d / (1 - Math.abs(2 * l - 1));
        h = (max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    }
    return [h, s * 100, l * 100];
}

function hslToHex(h, s, l) {
    h = mod(h, 360); s = clamp(s, 0, 100) / 100; l = clamp(l, 0, 100) / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    let [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

function mixHex(a, b, ratio) {
    const [r1, g1, b1] = hexToRgb(a), [r2, g2, b2] = hexToRgb(b);
    return rgbToHex(r1 + (r2 - r1) * ratio, g1 + (g2 - g1) * ratio, b1 + (b2 - b1) * ratio);
}

function contrastRatio(hexA, hexB) {
    const lum = hex => hexToRgb(hex).map(c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
        .reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0);
    const l1 = lum(hexA), l2 = lum(hexB);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function generateScheme(hex, kind) {
    const [h, s, l] = rgbToHsl(...hexToRgb(hex));
    const sat = Math.max(s, 28), mid = clamp(l, 22, 78);
    switch (kind) {
        case 'complementary': return [hex, hslToHex(h + 180, sat, mid), mixHex(hex, '#ffffff', 0.35), hslToHex(h + 180, sat, clamp(100 - mid, 18, 86))];
        case 'split': return [hex, hslToHex(h + 150, sat, mid), hslToHex(h + 210, sat, mid)];
        case 'monochromatic': return [hslToHex(h, s, clamp(l - 28, 6, 94)), hslToHex(h, s, clamp(l - 12, 10, 92)), hex, hslToHex(h, s, clamp(l + 18, 16, 94)), hslToHex(h, s, clamp(l + 36, 22, 97))];
        case 'triadic': return [hex, hslToHex(h + 120, sat, mid), hslToHex(h + 240, sat, mid)];
        case 'tetradic': return [hex, hslToHex(h + 90, sat, mid), hslToHex(h + 180, sat, mid), hslToHex(h + 270, sat, mid)];
        case 'analogous': return [hslToHex(h - 30, sat, l), hex, hslToHex(h + 30, sat, l), hslToHex(h + 60, sat, clamp(l + 10, 14, 88))];
        case 'shades': return [0, 0.2, 0.4, 0.6, 0.8].map(r => mixHex(hex, '#000000', r));
        case 'tints': return [0, 0.2, 0.4, 0.65, 0.85].map(r => mixHex(hex, '#ffffff', r));
        case 'tones': return [0, 0.25, 0.5, 0.72, 0.88].map(r => mixHex(hex, '#808080', r));
        default: return [];
    }
}

/** Opens the spacious color studio dialog synchronized with the active reading settings. */
export function openColorStudio({ slots, activeSlot, getColor, onPick, getPreviewColors, themeSlots = null }) {
    let slot = activeSlot;
    let saved = kept.get(SAVED_KEY, []);
    if (!Array.isArray(saved)) saved = [];
    saved = saved.map(c => normalizeHex(c, true)).filter(Boolean).slice(0, MAX_SAVED);
    let scheme = kept.get(SCHEME_KEY, 'complementary');
    if (!SCHEMES.some(([id]) => id === scheme)) scheme = 'complementary';

    const slotButtons = new Map();
    const tabs = slots.length > 1 ? h('div', { class: 'studio-tabs', role: 'tablist' }, slots.map(({ name, label }) => {
        const dot = h('span', { class: 'studio-tab-dot', 'aria-hidden': 'true' });
        const hexEl = h('span', { class: 'studio-tab-hex' });
        const btn = h('button', {
            type: 'button', role: 'tab', class: 'studio-tab', 'data-slot': name,
            onclick: () => { slot = name; sync(); }
        }, dot, h('span', { class: 'studio-tab-name' }, label), hexEl);
        slotButtons.set(name, { btn, dot, hexEl });
        return btn;
    })) : null;

    // Live mini book preview (shown when page + ink are editable)
    const previewOuter = h('div', { class: 'studio-preview-outer' });
    const previewPage = h('div', { class: 'studio-preview-page' }, t('colorStudio.sampleText'));
    const contrastBadge = h('span', { class: 'studio-contrast-badge' });
    const previewStrip = slots.length > 1 ? h('div', { class: 'studio-preview-strip' },
        previewOuter,
        h('div', { class: 'studio-preview-meta' }, h('span', {}, t('colorStudio.contrast')), contrastBadge)) : null;
    if (previewStrip) previewOuter.append(previewPage);

    // Col 1: Spectrum & Hue picker + optional EyeDropper
    const picker = document.createElement('hex-color-picker');
    picker.className = 'studio-hex-picker';
    picker.addEventListener('color-changed', event => {
        const parsed = normalizeHex(event.detail?.value, true);
        if (parsed) apply(parsed, { fromPicker: true });
    });
    const eyeBtn = typeof globalThis.EyeDropper === 'function' ? h('button', {
        type: 'button', class: 'studio-sub-btn',
        onclick: async () => {
            try {
                const { sRGBHex } = await new globalThis.EyeDropper().open();
                const parsed = normalizeHex(sRGBHex, true);
                if (parsed) apply(parsed);
            } catch { /* Dismissed. */ }
        }
    }, icon('pipette'), h('span', {}, t('settings.pickFromScreen'))) : null;

    // Col 2: HEX + Copy, HSB, RGB, + Save Color
    const swatchBox = h('div', { class: 'studio-active-swatch', 'aria-hidden': 'true' });
    const hexInput = h('input', {
        type: 'text', class: 'studio-hex-input', 'aria-label': t('settings.hexCode'),
        maxlength: '7', spellcheck: 'false', autocomplete: 'off',
        oninput: event => { const parsed = normalizeHex(event.target.value, false); if (parsed) apply(parsed, { fromHex: true }); },
        onchange: event => { const parsed = normalizeHex(event.target.value, true); if (parsed) apply(parsed); else hexInput.value = getColor(slot).toUpperCase(); },
        onblur: () => { hexInput.value = getColor(slot).toUpperCase(); }
    });
    let copyTimer = 0;
    const copyLabel = h('span', {}, t('colorStudio.copy'));
    const copyBtn = h('button', {
        type: 'button', class: 'studio-copy-btn',
        onclick: async () => {
            try { await navigator.clipboard?.writeText(getColor(slot).toUpperCase()); } catch { /* Clipboard unavailable. */ }
            copyLabel.textContent = t('colorStudio.copied');
            clearTimeout(copyTimer);
            copyTimer = setTimeout(() => { copyLabel.textContent = t('colorStudio.copy'); }, 1400);
        }
    }, copyLabel);

    const numField = (letter, min, max, step, onChange) => {
        const input = h('input', {
            type: 'number', class: 'studio-num-input', min: String(min), max: String(max), step: String(step),
            'aria-label': letter, oninput: () => onChange()
        });
        return { input, box: h('label', { class: 'studio-num-box' }, h('span', {}, letter), input) };
    };
    const fromHsbInputs = () => apply(hsbToHex(Number(hsbFields[0].input.value) || 0, Number(hsbFields[1].input.value) || 0, Number(hsbFields[2].input.value) || 0), { fromHsb: true });
    const fromRgbInputs = () => apply(rgbToHex(Number(rgbFields[0].input.value) || 0, Number(rgbFields[1].input.value) || 0, Number(rgbFields[2].input.value) || 0), { fromRgb: true });
    const hsbFields = [
        numField('H', 0, 360, 1, fromHsbInputs),
        numField('S', 0, 100, 1, fromHsbInputs),
        numField('B', 0, 100, 1, fromHsbInputs)
    ];
    const rgbFields = [
        numField('R', 0, 255, 1, fromRgbInputs),
        numField('G', 0, 255, 1, fromRgbInputs),
        numField('B', 0, 255, 1, fromRgbInputs)
    ];

    const saveColor = () => {
        const current = getColor(slot).toLowerCase();
        if (saved.includes(current)) { renderSaved(); return; }
        if (saved.length >= MAX_SAVED) saved = [...saved.slice(1), current];
        else saved = [...saved, current];
        kept.set(SAVED_KEY, saved);
        renderSaved();
    };
    const saveBtn = h('button', { type: 'button', class: 'studio-save-btn', onclick: saveColor }, icon('add'), h('span', {}, t('colorStudio.saveColor')));

    // Col 3: Saved Colors (10 slots) + Generate Color Schemes
    const savedCount = h('span', { class: 'studio-saved-count' });
    const savedGrid = h('div', { class: 'studio-saved-grid' });
    const renderSaved = () => {
        const current = getColor(slot).toLowerCase();
        savedCount.textContent = t('colorStudio.savedCount', { count: saved.length, max: MAX_SAVED });
        const nodes = [];
        for (let i = 0; i < MAX_SAVED; i += 1) {
            const hex = saved[i];
            if (hex) {
                const removeBtn = h('button', {
                    type: 'button', class: 'studio-saved-remove', title: t('common.delete'), 'aria-label': `${t('common.delete')} ${hex.toUpperCase()}`,
                    onclick: event => { event.stopPropagation(); saved = saved.filter((_, idx) => idx !== i); kept.set(SAVED_KEY, saved); renderSaved(); }
                }, icon('close'));
                const cell = h('div', { class: `saved-color-slot filled${hex === current ? ' active' : ''}` },
                    h('button', {
                        type: 'button', class: 'saved-color-pick', style: `background: ${hex}`,
                        title: hex.toUpperCase(), 'aria-label': hex.toUpperCase(), onclick: () => apply(hex)
                    }),
                    removeBtn);
                nodes.push(cell);
            } else if (i === saved.length) {
                nodes.push(h('button', {
                    type: 'button', class: 'saved-color-slot add-slot',
                    title: t('colorStudio.saveColor'), 'aria-label': t('colorStudio.saveColor'), onclick: saveColor
                }, icon('add')));
            } else {
                nodes.push(h('div', { class: 'saved-color-slot is-empty', 'aria-hidden': 'true' }));
            }
        }
        savedGrid.replaceChildren(...nodes);
    };

    const schemeSelect = h('select', {
        class: 'studio-scheme-select', 'aria-label': t('colorStudio.schemes'),
        onchange: event => { scheme = event.target.value; kept.set(SCHEME_KEY, scheme); renderSchemes(); }
    }, SCHEMES.map(([id, key]) => h('option', { value: id, selected: id === scheme }, t(key))));
    const schemeRow = h('div', { class: 'studio-scheme-row' });
    const renderSchemes = () => {
        const colors = generateScheme(getColor(slot), scheme);
        schemeRow.hidden = !colors.length;
        schemeRow.replaceChildren(...colors.map(hex => h('button', {
            type: 'button', class: 'scheme-chip', 'data-hex': hex, title: hex.toUpperCase(),
            onclick: () => apply(hex)
        }, h('span', { class: 'scheme-chip-swatch', style: `background: ${hex}` }), h('span', { class: 'scheme-chip-hex' }, hex.toUpperCase()))));
    };

    const themeSlotsBar = themeSlots ? h('div', { class: 'studio-theme-slots-bar' },
        h('span', { class: 'studio-field-head' }, t('colorStudio.saveToSlot')),
        h('div', { class: 'studio-theme-slots-row' })) : null;
    const renderThemeSlots = () => {
        if (!themeSlots || !themeSlotsBar) return;
        const row = themeSlotsBar.querySelector('.studio-theme-slots-row');
        const nodes = themeSlots.list().map(item => h('button', {
            type: 'button',
            class: `studio-theme-slot-btn${item.preset ? '' : ' is-custom-slot'}`,
            'data-theme-slot': String(item.index),
            title: `${t('colorStudio.saveToSlot')} · ${item.preset ? item.index + 1 : t('settings.themeCustom')}`,
            onclick: async () => { await themeSlots.save(item.index); renderThemeSlots(); }
        },
            item.empty
                ? h('span', { class: 'studio-theme-slot-swatch is-empty' }, icon('add'))
                : h('span', {
                    class: 'studio-theme-slot-swatch',
                    style: `background: ${item.page}; color: ${item.ink}; border-color: ${item.side === item.page ? 'rgba(255,255,255,0.28)' : item.side}`
                }, 'A'),
            h('span', { class: 'studio-theme-slot-label' }, item.preset ? String(item.index + 1) : t('settings.themeCustomShort'))));
        const prev = themeSlots.previous?.();
        if (prev && themeSlots.restorePrevious) {
            nodes.push(h('button', {
                type: 'button', class: 'studio-restore-btn',
                title: t('settings.restorePreviousCustom'),
                onclick: () => { if (themeSlots.restorePrevious()) sync(); }
            },
                h('span', {
                    class: 'theme-restore-swatch',
                    'aria-hidden': 'true',
                    style: `background: ${prev.page}; color: ${prev.ink}; border-color: ${prev.side === prev.page ? 'rgba(255,255,255,0.35)' : prev.side}`
                }, 'A'),
                icon('undo'),
                h('span', {}, t('settings.restorePreviousCustomShort'))));
        }
        row.replaceChildren(...nodes);
    };

    const dialog = h('dialog', {
        class: 'modal-overlay reader-modal color-studio-modal', 'aria-label': t('colorStudio.title'),
        onclick: event => { if (event.target === dialog) dialog.close(); },
        onclose: () => { clearTimeout(copyTimer); dialog.remove(); }
    }, h('div', { class: 'glass-panel modal-card color-studio-card' },
        h('div', { class: 'modal-header studio-header' },
            h('div', { class: 'modal-title' }, h('h2', {}, t('colorStudio.title'))),
            h('button', { type: 'button', class: 'close-btn', title: t('common.close'), 'aria-label': t('common.close'), onclick: () => dialog.close() }, icon('close'))),
        tabs,
        previewStrip,
        h('div', { class: 'studio-grid' },
            h('div', { class: 'studio-col studio-col-picker' },
                picker,
                h('p', { class: 'studio-hint' }, t('colorStudio.dragHint')),
                eyeBtn),
            h('div', { class: 'studio-col studio-col-values' },
                h('div', { class: 'studio-field-head' }, 'HEX'),
                h('div', { class: 'studio-hex-bar' }, swatchBox, hexInput, copyBtn),
                h('div', { class: 'studio-field-head' }, 'HSB'),
                h('div', { class: 'studio-tri-row' }, ...hsbFields.map(f => f.box)),
                h('div', { class: 'studio-field-head' }, 'RGB'),
                h('div', { class: 'studio-tri-row' }, ...rgbFields.map(f => f.box)),
                saveBtn),
            h('div', { class: 'studio-col studio-col-saved' },
                h('div', { class: 'studio-section-row' }, h('span', { class: 'studio-field-head' }, t('colorStudio.savedColors')), savedCount),
                savedGrid,
                h('p', { class: 'studio-hint' }, t('colorStudio.savedHint', { max: MAX_SAVED })),
                h('div', { class: 'studio-field-head studio-scheme-head' }, t('colorStudio.schemes')),
                schemeSelect,
                schemeRow)),
        themeSlotsBar));

    const sync = (opts = {}) => {
        const hex = (normalizeHex(getColor(slot), true) || '#181818').toLowerCase();
        const upper = hex.toUpperCase();
        const [r, g, b] = hexToRgb(hex), [hh, ss, bb] = rgbToHsb(r, g, b);

        for (const [name, { btn, dot, hexEl }] of slotButtons) {
            const val = (normalizeHex(getColor(name), true) || '#181818').toLowerCase();
            const on = name === slot;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-selected', String(on));
            dot.style.background = val;
            hexEl.textContent = val.toUpperCase();
        }
        if (previewStrip && getPreviewColors) {
            const { side, page, ink } = getPreviewColors();
            previewOuter.style.background = side;
            previewPage.style.background = page;
            previewPage.style.color = ink;
            const ratio = contrastRatio(page, ink);
            const grade = ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : t('colorStudio.lowContrast');
            contrastBadge.textContent = `${ratio.toFixed(1)}:1 · ${grade}`;
            contrastBadge.dataset.ok = String(ratio >= 4.5);
        }

        swatchBox.style.background = hex;
        if (!opts.fromPicker && picker.color?.toLowerCase() !== hex) picker.color = hex;
        if (!opts.fromHex && document.activeElement !== hexInput) hexInput.value = upper;
        if (!opts.fromHsb) {
            const vals = [Math.round(hh), Math.round(ss), Math.round(bb)];
            hsbFields.forEach((f, i) => { if (document.activeElement !== f.input) f.input.value = String(vals[i]); });
        }
        if (!opts.fromRgb) {
            const vals = [r, g, b];
            rgbFields.forEach((f, i) => { if (document.activeElement !== f.input) f.input.value = String(vals[i]); });
        }
        renderSaved();
        renderSchemes();
        renderThemeSlots();
    };

    const apply = (hex, opts = {}) => {
        onPick(slot, hex.toLowerCase());
        sync(opts);
    };

    document.body.append(dialog);
    dialog.showModal();
    sync();
    return dialog;
}
