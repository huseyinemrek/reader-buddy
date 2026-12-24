// The little Markdown a model writes, as elements of the page. Nothing of it is ever read as HTML.
import { h, icon, toast } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';

const INLINE = /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|(?<![\p{L}\d*])\*([^*\n]+?)\*(?![\p{L}\d*])|(?<![\p{L}\d_])_([^_\n]+?)_(?![\p{L}\d_])|\[\[([^\]\n|]+)\|([^\]\n]+)\]\]|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\[((?:B\d+:|S)\d+)\]|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"])/gu;

/** Copies text to the clipboard and briefly switches `trigger` to a check mark. */
export async function copyText(text, trigger, labelKey = 'chatPanel.copyMessage') {
    try {
        await navigator.clipboard.writeText(text);
        if (trigger) {
            const label = trigger.querySelector('span');
            trigger.replaceChildren(icon('check'), ...(label ? [h('span', {}, t('chatPanel.copied'))] : []));
            trigger.setAttribute('aria-label', t('chatPanel.copied'));
            trigger.title = t('chatPanel.copied');
            clearTimeout(trigger._copyTimer);
            trigger._copyTimer = setTimeout(() => {
                trigger.replaceChildren(icon('copy'), ...(label ? [h('span', {}, t(labelKey))] : []));
                trigger.setAttribute('aria-label', t(labelKey));
                trigger.title = t(labelKey);
            }, 1800);
        }
    } catch {
        toast(t('chatPanel.copyFailed'));
    }
}

/** `cite(id, label)` gives the element that stands for a place in a book, or nothing when the place is unknown. */
export function inline(text, cite) {
    const parts = [], out = (address, name) => h('a', { href: address, target: '_blank', rel: 'noopener noreferrer' }, name);
    let from = 0;
    for (const match of text.matchAll(INLINE)) {
        const [whole, , code, bold, strong, italic, slanted, wikiId, wikiLabel, name, address, place, bare] = match;
        parts.push(text.slice(from, match.index));
        parts.push(
            code ? h('code', {}, code.trim())
                : bold || strong ? h('strong', {}, ...inline(bold || strong, cite))
                    : italic || slanted ? h('em', {}, ...inline(italic || slanted, cite))
                        : wikiId ? cite(wikiId, wikiLabel) || wikiLabel
                            : address ? out(address, name)
                                : place ? cite(place) || ''
                                    : out(bare, bare)
        );
        from = match.index + whole.length;
    }
    return [...parts, text.slice(from)].filter(part => part !== '');
}

const LIST = /^(\s*)(?:([-*+•])|(\d+)[.)])\s+(.*)$/u, RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u, HEADING = /^(#{1,6})\s+(.*?)\s*#*$/u, FENCE = /^\s*(```|~~~)\s*([\w.+#-]*)/u, ROW = /^\s*\|.*\|\s*$/u;
const cells = line => line.trim().slice(1, -1).split(/(?<!\\)\|/u).map(cell => cell.trim().replaceAll('\\|', '|'));
const starts = line => LIST.test(line) || RULE.test(line) || HEADING.test(line) || FENCE.test(line) || ROW.test(line) || /^\s*>/u.test(line);

function codeBlock(lang, body) {
    const copy = h('button', { type: 'button', class: 'ai-code-copy', 'aria-label': t('chatPanel.copyCode'), title: t('chatPanel.copyCode'), onclick: () => copyText(body, copy, 'chatPanel.copyCode') }, icon('copy'), h('span', {}, t('chatPanel.copyCode')));
    return h('div', { class: 'ai-code-block' }, h('div', { class: 'ai-code-head' }, h('span', { class: 'ai-code-lang' }, lang || ''), copy), h('pre', {}, h('code', {}, body)));
}

function list(lines, cite) {
    const [, indent, , number] = LIST.exec(lines[0]), box = h(number ? 'ol' : 'ul', number && number !== '1' ? { start: number } : {});
    while (lines.length) {
        const [, own, , , text] = LIST.exec(lines.shift()), inside = [];
        while (lines.length && !(LIST.test(lines[0]) && LIST.exec(lines[0])[1].length <= own.length)) inside.push(lines.shift());
        box.append(h('li', {}, ...inline(text, cite), ...markdown(inside.map(line => line.slice(Math.min(own.length + 2, line.search(/\S|$/u)))).join('\n'), cite)));
        if (lines.length && LIST.exec(lines[0])[1].length < indent.length) break;
    }
    return box;
}

export function markdown(text, cite = () => null) {
    const lines = String(text || '').replace(/\r/gu, '').split('\n'), made = [];
    const take = test => { const taken = []; while (lines.length && test(lines[0])) taken.push(lines.shift()); return taken; };
    while (lines.length) {
        const line = lines[0];
        if (!line.trim()) lines.shift();
        else if (FENCE.test(line)) {
            const [, , lang] = FENCE.exec(lines.shift());
            const body = take(next => !/^\s*(```|~~~)\s*$/u.test(next)).join('\n');
            lines.shift();
            made.push(codeBlock(lang, body));
        } else if (RULE.test(line)) { lines.shift(); made.push(h('hr')); }
        else if (HEADING.test(line)) { const [, , words] = HEADING.exec(lines.shift()); made.push(h('h3', {}, ...inline(words, cite))); }
        else if (/^\s*>/u.test(line)) made.push(h('blockquote', {}, ...markdown(take(next => /^\s*>/u.test(next)).map(next => next.replace(/^\s*> ?/u, '')).join('\n'), cite)));
        else if (ROW.test(line)) {
            const rows = take(next => ROW.test(next)).map(cells), headed = rows[1]?.every(cell => /^:?-+:?$/u.test(cell));
            made.push(h('div', { class: 'wide' }, h('table', {}, ...rows.filter((_, i) => !headed || i !== 1).map((row, i) => h('tr', {}, ...row.map(cell => h(headed && !i ? 'th' : 'td', {}, ...inline(cell, cite))))))));
        } else if (LIST.test(line)) made.push(list(take(next => LIST.test(next) || /^\s+\S/u.test(next)), cite));
        else { lines.shift(); made.push(h('p', {}, ...inline([line, ...take(next => next.trim() && !starts(next))].join('\n'), cite))); }
    }
    return made;
}
