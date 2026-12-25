// What a voice is given of a book: its sentences, without what only the eye reads, and where each letter of them stands.
const SCRIPTS = [['ja', /[\u3040-\u30ff]/gu, 0.05], ['ko', /[\uac00-\ud7af]/gu, 0.3], ['zh', /[\u4e00-\u9fff]/gu, 0.3], ['ar', /[\u0600-\u06ff]/gu, 0.3], ['he', /[\u0590-\u05ff]/gu, 0.3], ['el', /[\u0370-\u03ff]/gu, 0.3], ['th', /[\u0e00-\u0e7f]/gu, 0.3],
    ['hi', /[\u0900-\u097f]/gu, 0.3], ['ka', /[\u10a0-\u10ff]/gu, 0.3], ['hy', /[\u0530-\u058f]/gu, 0.3], ['am', /[\u1200-\u137f]/gu, 0.3], ['ru', /[\u0400-\u04ff]/gu, 0.3]];
const COMMON = Object.entries({
    en: 'the and of to in is that it was for with as on be by this are from at not have you he she they', tr: 've bir bu da de için ile çok olarak daha gibi ama ne kadar sonra ya olan değil ben sen o biz şey var',
    de: 'der die und das ist nicht zu den von mit sich des auf für ein eine dem im auch es ich', fr: 'le la les et des est une un que du pour dans pas qui sur au avec ce il elle je', es: 'el la los las de que y en un una es por con para del se no su lo como',
    it: 'il la di che è un una per non sono del della con si le gli lo come anche', pt: 'o a os as de que e do da em um uma para com não é se no na mais como', nl: 'de het een en van is dat niet in op te zijn met voor die ik je', pl: 'i w nie się na że z do jest to jak ale po co tak', sv: 'och att det som en på är av för med till den inte har jag'
}).map(([language, words]) => [language, new Set(words.split(' '))]);

/** The language a text is written in: its script, else whose common words it uses most; `declared` when neither tells. */
export function guessLanguage(text, declared = '') {
    const sample = text.slice(0, 4000), letters = (sample.match(/\p{L}/gu) || []).length, said = declared?.slice(0, 2).toLowerCase() || '';
    if (letters < 20) return said;
    for (const [language, letter, share] of SCRIPTS) if ((sample.match(letter) || []).length >= share * letters) return language;
    const words = sample.toLowerCase().match(/\p{L}+/gu) || [], counts = COMMON.map(([language, common]) => [words.filter(word => common.has(word)).length, language]).sort((a, b) => b[0] - a[0]);
    return counts[0][0] > 2 ? counts[0][1] : said;
}
/** "tr-TR-EmelNeural" -> "Emel" */
export const voiceName = name => name.split('-').slice(2).join('-').replace(/(?:Multilingual)?Neural$/u, '');

const UNSPOKEN = 'math, .katex, pre, code, rt, rp, script, style, svg, [aria-hidden=true], .footnote-ref, sup a';
/** The text of a paragraph as it is spoken, and for each of its letters the letter of the paragraph. */
function spokenOf(element) {
    if (element.closest('[data-unspoken], pre, table.code, figure:not(:has(figcaption, .said))')) return { text: '', map: [] };
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), map = [];
    let text = '', at = 0;
    while (walker.nextNode()) {
        const { data, parentElement } = walker.currentNode;
        const lines = parentElement.closest('.said');   // the words of a picture: the voice rests after each line
        if (!parentElement.closest(UNSPOKEN)) for (let i = 0; i < data.length; i += 1) {
            const letter = data[i];
            if (lines && letter === '\n' && /[\p{L}\p{N})\]]\s*$/u.test(text)) { text = `${text.trimEnd()}, `; map.length = text.length - 2; map.push(at + i, at + i); continue; }
            if (letter === '\u00ad' || /\s/u.test(letter) && (!text || text.endsWith(' '))) continue;
            text += /\s/u.test(letter) ? ' ' : letter; map.push(at + i);
        }
        at += data.length;
    }
    return { text, map };
}
const SIZES = [120, 180, 260], LONGEST = 1800;   // short initial stretch for quick start; later stretches stay small enough to stream smoothly in parallel
/** Where to end a stretch of about `size` letters: after a sentence, else after a word. */
function cut(text, size) {
    if (text.length <= size * 1.4) return text.length;
    let end = 0;
    for (const { index, segment } of new Intl.Segmenter('tr', { granularity: 'sentence' }).segment(text.slice(0, LONGEST))) { if (end && index + segment.length > size) break; end = index + segment.length; }
    return end < text.length && end < LONGEST ? end : text.slice(0, LONGEST).lastIndexOf(' ') + 1 || LONGEST;
}
/**
 * The stretches to read from a place ({ index, char }) on: { text, placeOf(letter) }. Short paragraphs that follow each other
 * are read as one, or each would be a request of a second. Nothing is worked out before it is asked for.
 */
export function* stretches(blocks, from) {
    let text = '', parts = [], made = 0;
    const finish = () => {
        const own = parts, stretch = { text, placeOf(letter) { const part = own.findLast(({ start }) => start <= letter); return { index: part.index, char: part.map[Math.min(part.map.length - 1, part.from + letter - part.start)] }; } };
        text = ''; parts = []; made += 1;
        return stretch;
    };
    for (let index = from.index; index < blocks.length; index += 1) {
        const spoken = spokenOf(blocks[index]), first = index === from.index ? spoken.map.findIndex(letter => letter >= from.char) : 0;
        for (let at = first < 0 ? spoken.text.length : first; at < spoken.text.length;) {
            const size = SIZES[Math.min(made, SIZES.length - 1)], rest = spoken.text.slice(at);
            if (!/[\p{L}\p{N}]/u.test(rest)) break;
            if (text && text.length + rest.length > size) { yield finish(); continue; }
            const length = text ? rest.length : cut(rest, size);
            // A heading ends without a full stop, and the voice pauses there; a paragraph the page's end had cut goes on without a pause.
            if (text) text = blocks[index].classList.contains('goes-on') ? text.replace(/(-)?$/u, (_, hyphen) => hyphen ? '' : ' ') : text + (/[.!?…:;]\s*$/u.test(text) ? ' ' : '. ');
            parts.push({ start: text.length, index, from: at, map: spoken.map });
            text += rest.slice(0, length);
            at += length;
            if (at < spoken.text.length) yield finish();
        }
    }
    if (text) yield finish();
}
