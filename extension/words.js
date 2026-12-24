// Pure dictionary lookup for extension contexts (including Service Worker where document is absent).
import tr from './core/words/tr.js';
import en from './core/words/en.js';

const WORDS = { tr, en };
const lookup = (words, key) => {
    const found = key.split('.').reduce((part, name) => part?.[name], words);
    return typeof found === 'string' ? found : undefined;
};

export function extensionLanguage() {
    const raw = (globalThis.chrome?.i18n?.getUILanguage?.() || globalThis.navigator?.language || 'tr').toLowerCase().slice(0, 2);
    return WORDS[raw] ? raw : 'tr';
}

export function t(key, params = {}) {
    const words = WORDS[extensionLanguage()] || tr;
    const text = (params.count === 1 ? lookup(words, `${key}One`) : undefined) ?? lookup(words, key) ?? lookup(tr, key) ?? key;
    return text.replace(/\{(\w+)\}/gu, (whole, name) => (params[name] === undefined ? whole : String(params[name])));
}
