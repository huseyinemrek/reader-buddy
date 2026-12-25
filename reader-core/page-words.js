// The words of a printed page, unseen over its picture, so that they can be selected and copied; and its links. They stand in a
// closed shadow root, where reading aloud and the search of the text do not meet the book a second time.
import { h, api } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';

const STYLE = `:host { position: absolute; inset: 0; container-type: inline-size; cursor: text; user-select: text; -webkit-user-select: text; }
span, br { position: absolute; color: transparent; white-space: pre; line-height: 1; transform-origin: 0 0; font-family: sans-serif; }
span::selection { color: transparent; background: rgba(45, 118, 230, .3); }
br::selection { background: none; }`;
const pen = document.createElement('canvas').getContext('2d');

/** Puts them on `sheet`, the page `number` of the book `id`. */
export async function addWords(sheet, id, number) {
    const { words, links } = await api(`/books/${id}/pages/${number}/words`), host = h('div', { class: 'page-words', 'aria-hidden': 'true', 'data-tts-ignore': 'true' }), root = host.attachShadow({ mode: 'closed' });
    pen.font = '100px sans-serif';
    root.append(h('style', {}, STYLE), ...words.flatMap(([text, x, y, size, long, angle, ends, down]) => {
        const stretch = 100 * long / (size * (down ? 100 * [...text].length : pen.measureText(text).width) || 1);
        const word = h('span', { style: `left: ${100 * x}%; top: ${100 * y}%; font-size: ${100 * size}cqw; ${down ? 'writing-mode: vertical-rl; ' : ''}transform: rotate(${angle}rad) ${down ? 'scaleY' : 'scaleX'}(${stretch})` }, text);
        return ends ? [word, h('br')] : [word];
    }));
    sheet.append(host, ...links.map(({ box: [x, y, width, height], url, page }) => h('a', {
        class: 'printed-link', style: `left: ${100 * x}%; top: ${100 * y}%; width: ${100 * width}%; height: ${100 * height}%`,
        ...(url ? { href: url, title: url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': url } : { href: `#page-${page}`, title: t('common.page', { page }), 'aria-label': t('common.page', { page }) })
    })));
}
