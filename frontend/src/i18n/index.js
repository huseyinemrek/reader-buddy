// The words of the site in the reader's language. Whoever shows a text calls t() then; a change of language updates subscribers.
import { kept } from '../services/api.js';
import tr from './words/tr.js';
import en from './words/en.js';

export const LANGUAGES = { tr: ['Türkçe', tr], en: ['English', en] };
let language = LANGUAGES[kept.get('language', '')] ? kept.get('language', '') : 'tr';
const listeners = new Set();
if (typeof document !== 'undefined') document.documentElement.lang = language;

export const getLanguage = () => language;
/** For dates, numbers and sorting. */
export const locale = () => ({ tr: 'tr-TR', en: 'en-US' })[language];
export function setLanguage(next) {
    kept.set('language', next);
    language = next;
    if (typeof document !== 'undefined') document.documentElement.lang = next;
    for (const listener of listeners) listener();
}
export function onLanguage(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

const find = (words, key) => {
    const found = key.split('.').reduce((part, name) => part?.[name], words);
    return typeof found === 'string' ? found : undefined;
};

/** The text of a key ("library.empty"); {name} in it takes params.name. For `count: 1` a language may have its own "keyOne". */
export function t(key, params = {}) {
    const words = LANGUAGES[language][1];
    const text = (params.count === 1 ? find(words, `${key}One`) : undefined) ?? find(words, key) ?? find(tr, key) ?? key;
    return text.replace(/\{(\w+)\}/gu, (whole, name) => params[name] ?? whole);
}
