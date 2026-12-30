// The words of a printed page, unseen over its picture, so that they can be selected and copied; and its links. They stand in a
// closed shadow root, where reading aloud and the search of the text do not meet the book a second time.
import { h, api } from './ui.js';
import { fold } from './fold.js';
import { reachesOf } from './reaches.js';
import { t } from '../frontend/src/i18n/index.js';

const STYLE = `:host { position: absolute; inset: 0; container-type: inline-size; pointer-events: none; user-select: text; -webkit-user-select: text; }
span, br { position: absolute; pointer-events: auto; cursor: text; color: transparent; white-space: pre; line-height: 1; transform-origin: 0 0; font-family: sans-serif; }
span::selection { color: transparent; background: rgba(45, 118, 230, .3); }
br::selection { background: none; }
::highlight(word) { color: transparent; background-color: rgba(255, 200, 30, .42); text-decoration: underline; text-decoration-color: rgba(180, 110, 0, .85); text-decoration-thickness: 2px; }`;
const pen = globalThis.document?.createElement?.('canvas').getContext('2d');
const strip = text => fold(text).replace(/[\s-]/gu, '');

/** Compact folded letter index over a page's text runs, stripping spaces and line-end hyphens so split words still match. */
export function indexRuns(runs) {
    let text = '';
    const nodes = [], offsets = [], ends = [];
    for (const { node, raw } of runs) {
        let at = 0;
        for (const letter of raw) {
            const part = strip(letter);
            for (const ch of part) { text += ch; nodes.push(node); offsets.push(at); ends.push(at + letter.length); }
            at += letter.length;
        }
    }
    return { text, nodes, offsets, ends };
}

/** Locates a spoken word from `blockText[char..char+length]` in `index` near `hint`, returning `{ from, to }` in `index.text`. */
export function findRunSpan(index, blockText, char, length, hint = 0) {
    const before = strip(blockText.slice(0, char)), word = strip(blockText.slice(char, char + length)), after = strip(blockText.slice(char + length));
    if (!word || !index.text) return null;
    const windows = [
        [before.slice(-32), after.slice(0, 32)],
        [before.slice(-16), after.slice(0, 16)],
        [before.slice(-8), after.slice(0, 8)],
        ['', after.slice(0, 16)],
        [before.slice(-16), ''],
        ['', '']
    ];
    for (const [pre, post] of windows) {
        const needle = pre + word + post;
        let at = index.text.indexOf(needle, Math.max(0, hint - pre.length));
        if (at < 0) at = index.text.indexOf(needle);
        if (at >= 0) return { from: at + pre.length, to: at + pre.length + word.length };
    }
    return null;
}

function rangesFor(index, from, to) {
    const ranges = [];
    for (let i = from; i < to;) {
        const node = index.nodes[i];
        let j = i + 1;
        while (j < to && index.nodes[j] === node) j += 1;
        const range = node.ownerDocument.createRange();
        range.setStart(node, index.offsets[i]);
        range.setEnd(node, index.ends[j - 1]);
        ranges.push(range);
        i = j;
    }
    return ranges;
}

/** Puts them on `sheet`, the page `number` of the book `id`. Returns `{ locate }` for highlighting without exposing the closed shadow root. */
export async function addWords(sheet, id, number) {
    const { words, links } = await api(`/books/${id}/pages/${number}/words`), host = h('div', { class: 'page-words', 'aria-hidden': 'true', 'data-tts-ignore': 'true' }), root = host.attachShadow({ mode: 'closed' });
    pen.font = '100px sans-serif';
    const spans = [], high = sheet.offsetHeight / sheet.offsetWidth || 1, level = words.filter(([, , , , , angle, , down]) => !angle && !down), reaches = new Map(reachesOf(level.map(([, x, y, size, long]) => [x, y * high, long, size]), high).map((reach, i) => [level[i], reach]));
    root.append(h('style', {}, STYLE), ...words.flatMap(run => {
        const [text, x, y, size, long, angle, ends, down] = run, [up, right, below, left] = reaches.get(run) || [0, 0, 0, 0], room = value => `${100 * value}cqw`;
        const stretch = 100 * long / (size * (down ? 100 * [...text].length : pen.measureText(text).width) || 1);
        const word = h('span', { style: `left: ${100 * x}%; top: ${100 * y}%; font-size: ${100 * size}cqw; ${down ? 'writing-mode: vertical-rl; ' : ''}margin: ${room(-up)} 0 0 ${room(-left / stretch)}; padding: ${[up, right / stretch, below, left / stretch].map(room).join(' ')}; transform-origin: ${room(left / stretch)} ${room(up)}; transform: rotate(${angle}rad) ${down ? 'scaleY' : 'scaleX'}(${stretch})` }, text);
        spans.push(word);
        return ends ? [word, h('br')] : [word];
    }));
    sheet.append(host, ...links.map(({ box: [x, y, width, height], url, page }) => h('a', {
        class: 'printed-link', style: `left: ${100 * x}%; top: ${100 * y}%; width: ${100 * width}%; height: ${100 * height}%`,
        ...(url ? { href: url, title: url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': url } : { href: `#page-${page}`, title: t('common.page', { page }), 'aria-label': t('common.page', { page }) })
    })));
    let index = null;
    return {
        locate(blockText, char, length, hint = 0) {
            index ||= indexRuns(spans.filter(span => span.firstChild).map(span => ({ node: span.firstChild, raw: span.firstChild.data })));
            const hit = findRunSpan(index, blockText, char, length, hint);
            return hit ? { ranges: rangesFor(index, hit.from, hit.to), cursor: hit.from } : { ranges: [], cursor: hint };
        }
    };
}
