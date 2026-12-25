// Pure character speech helpers: markdown stripping, sentence chunking, mouth envelope, and voice selection.
import { getLanguage, t } from '../i18n/index.js';
import { voiceName } from '../../../reader-core/spoken.js';

const PIECE_CHARS = 320;
const GENDER_VOICES = {
    tr: { female: 'tr-TR-EmelNeural', male: 'tr-TR-AhmetNeural' },
    en: { female: 'en-US-AriaNeural', male: 'en-US-GuyNeural' }
};
const NATIVE_VOICE = { tr: /^tr-/i, en: /^en-(?:US|GB)-/i };

export const isNativeFor = (name, language) => (NATIVE_VOICE[language] || NATIVE_VOICE.tr).test(name);
export const speaksLanguage = (name, language) => isNativeFor(name, language) || /Multilingual/i.test(name);

/** Strips markup, citations, code blocks, math delimiters, and URLs before reading aloud. */
export function spokenText(markdown) {
    return String(markdown || '')
        .replace(/```[\s\S]*?(?:```|$)/gu, ' ')
        .replace(/~~~/gu, ' ')
        .replace(/\$\$[\s\S]*?\$\$/gu, ' ')
        .replace(/\[\[(?:[^\]\n|]+)\|([^\]\n]+)\]\]/gu, '$1')
        .replace(/\[(?:B\d+:|S)\d+\]/gu, '')
        .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/gu, '$1')
        .replace(/https?:\/\/\S+/gu, '')
        .split(/\r?\n/u)
        .map(line => line
            .replace(/^\s*(?:[-*+•>]|#{1,6}|\d+[.)])\s+/u, '')
            .replace(/[*_`#|]+/gu, '')
            .replace(/\s+([.,;:!?…])/gu, '$1')
            .replace(/\s+/gu, ' ')
            .trim())
        .filter(line => /[\p{L}\p{N}]/u.test(line))
        .map(line => /[.!?…:;,]["'”’)]*$/u.test(line) ? line : `${line}.`)
        .join(' ');
}

/** Splits text into whole-sentence chunks up to `limit` chars; keeps the first sentence solo for fast start. */
export function speechPieces(text, language = getLanguage(), limit = PIECE_CHARS) {
    const clean = String(text || '').trim();
    if (!clean) return [];
    const segmenter = new Intl.Segmenter(language, { granularity: 'sentence' });
    const sentences = [...segmenter.segment(clean)].flatMap(({ segment }) => {
        const parts = [];
        let rest = segment.trim();
        while (rest.length > limit) {
            const space = rest.lastIndexOf(' ', limit);
            const cut = space > 0 ? space : limit;
            parts.push(rest.slice(0, cut));
            rest = rest.slice(cut).trim();
        }
        return rest ? [...parts, rest] : parts;
    });
    const pieces = [];
    for (const sentence of sentences) {
        const last = pieces.length - 1;
        if (last > 0 && pieces[last].length + 1 + sentence.length <= limit) pieces[last] += ` ${sentence}`;
        else pieces.push(sentence);
    }
    return pieces;
}

/** Frame-rate independent envelope follower mapping voice loudness to mouth-open state. */
export function createMouth() {
    let fast = 0, slow = 0, open = false, changed = -Infinity, last = null;
    const follow = (elapsed, ms) => 1 - Math.exp(-elapsed / ms);
    return {
        get level() { return fast; },
        step(now, loudness, speaking) {
            const elapsed = last === null ? 16 : Math.min(200, Math.max(0, now - last));
            last = now;
            fast += (loudness - fast) * follow(elapsed, 20);
            slow += (loudness - slow) * follow(elapsed, 230);
            const held = now - changed;
            let want = speaking && fast > 0.02 && fast > slow * 0.9;
            if (open && held > 170) want = false;
            if (want !== open && held > (open ? 70 : 75)) { open = want; changed = now; }
            return open;
        }
    };
}

const defaultVoiceOf = (character, language = getLanguage()) => {
    if (character?.voice && speaksLanguage(character.voice, language)) return character.voice;
    const pair = GENDER_VOICES[language] || GENDER_VOICES.tr;
    return pair[character?.gender] || pair.female;
};

export const resolveVoice = (character, language, availableVoices = []) => {
    const preferred = defaultVoiceOf(character, language);
    if (!availableVoices.length) return preferred;
    if (availableVoices.some(voice => voice.name === preferred)) return preferred;
    const offered = availableVoices
        .filter(voice => speaksLanguage(voice.name, language))
        .sort((a, b) => Number(isNativeFor(b.name, language)) - Number(isNativeFor(a.name, language)));
    return offered[0]?.name || preferred;
};

export const labelOfVoice = voice => {
    const short = voiceName(voice.name);
    const key = /Multilingual/i.test(voice.name)
        ? 'characterChat.voiceMultilingual'
        : /^en-GB-/i.test(voice.name) ? 'characterChat.voiceBritish' : 'characterChat.voiceNative';
    return t(key, { name: short });
};
