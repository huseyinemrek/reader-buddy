// The document as clean HTML: the same markup for the reader and the EPUB.
import katex from 'katex';

export const escape = value => String(value).toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/gu, '')
    .replace(/[&<>"]/gu, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);

const math = (latex, displayMode, text) => {
    try { return katex.renderToString(latex, { output: 'mathml', displayMode, throwOnError: true, trust: false }); }
    catch { return `<span>${escape(text || latex)}</span>`; }
};

const inlineHtml = (inlines, link) => inlines.map(run => {
    if (run.br) return '<br/>';
    if (run.latex) return math(run.latex, false, run.text);
    let html = escape(run.text);
    if (run.ruby) html = `<ruby>${html}<rt>${escape(run.ruby)}</rt></ruby>`;
    if (run.mono) html = `<code>${html}</code>`;
    if (run.italic) html = `<i>${html}</i>`;
    if (run.bold) html = `<b>${html}</b>`;
    if (run.colour) html = `<span class="tint" style="--tint: ${escape(run.colour)}">${html}</span>`;
    if (run.tracking) html = `<span style="letter-spacing: ${run.tracking}em">${html}</span>`;
    if (run.script) html = `<${run.script}>${html}</${run.script}>`;
    const href = run.href || run.page && link(run.page);
    return href ? `<a href="${escape(href)}">${html}</a>` : html;
}).join('');

/** @param image (block) => the address of a figure's picture; @param link (page) => the address of a page */
export function documentHtml(blocks, { image, link = page => `#page-${page}`, pageWidth = () => 612, usualSpace = 0 } = {}) {
    const out = [];
    let list = null, open = false, way = null;
    const closeList = () => { while (list) { out.push('</li></ul>'); list = list.up; } };
    const turnTo = next => { if (next === way) return; closeList(); if (way) out.push('</div>'); if (next) out.push(`<div class="way ${next}">`); way = next; };   // words stand as they do on the printed page
    for (const block of blocks) {
        const attributes = (...classes) => {
            const names = classes.filter(Boolean).join(' ');
            // The book's own sizes and distances, in ems; an element's em is its own size.
            const size = block.size || 1, style = [(size !== 1 || block.type === 'heading') && `font-size: ${size}em`, block.space && !(block.type === 'paragraph' && !block.start && block.space === usualSpace) && `margin-block-start: ${Math.round(block.space / size * 100) / 100}em`,
                block.type === 'entry' && block.inset[0] && `margin-inline-start: ${block.inset[0]}em`, block.quote && `margin-inline-start: ${block.inset[0]}em; margin-inline-end: ${block.inset[1]}em`,
                block.left && `margin-inline-start: min(${Math.round(block.left / size * 100) / 100}em, 40%)`].filter(Boolean).join('; ');
            const said = [...(block.inlines || []), ...(block.rows?.flat(2) || [])].map(run => run.text).join(''), rtl = (said.match(/[\u0590-\u08ff\ufb1d-\ufefc]/gu)?.length || 0) > said.length / 3;
            return `${rtl ? ' dir="rtl"' : ''} id="${block.id}" data-page="${block.page}"${names ? ` class="${names}"` : ''}${style ? ` style="${style}"` : ''}`;
        };
        if (block.start || !open) {
            closeList(); turnTo(null);
            if (open) out.push('</section>');
            out.push(`<section class="leaf"${block.leaf ? ` style="min-height: ${block.leaf}em"` : ''}>`);
            open = true;
        }
        turnTo(block.way || null);
        if (block.type === 'item') {
            while (list && block.depth < list.depth - 6) { out.push('</li></ul>'); list = list.up; }
            if (!list || block.depth > list.depth + 6) { out.push(/[\u0590-\u08ff]/u.test(block.inlines[0]?.text) ? '<ul dir="rtl">' : '<ul>'); list = { depth: block.depth, up: list }; } else out.push('</li>');
            out.push(`<li${attributes()}><span class="marker">${escape(block.marker)}</span> ${inlineHtml(block.inlines, link)}`);
            continue;
        }
        closeList();
        const caption = block.caption ? `<figcaption>${inlineHtml(block.caption, link)}</figcaption>` : '';
        if (block.type === 'heading') out.push(`<h${block.level}${attributes(block.align)}>${inlineHtml(block.inlines, link)}</h${block.level}>`);
        else if (block.type === 'paragraph') {
            const tag = block.quote ? 'blockquote' : 'p';
            out.push(`<${tag}${attributes(block.align, block.indent && !block.quote && 'indent', block.hang && 'hang', block.goesOn && 'goes-on', block.lying && `lying-${block.lying}`)}>${inlineHtml(block.inlines, link)}</${tag}>`);
        } else if (block.type === 'entry') {
            const inner = `<span>${inlineHtml(block.inlines, link)}</span><span class="dots"></span><span>${escape(block.number)}</span>`;
            out.push(`<p${attributes('entry')}>${block.target ? `<a href="${escape(link(block.target))}">${inner}</a>` : inner}</p>`);
        } else if (block.type === 'code') out.push(`<pre${attributes()}>${escape(block.text)}</pre>`);
        else if (block.type === 'formula') out.push(`<div${attributes('formula')}>${math(block.latex, true, block.text)}${block.label ? `<span class="label">${escape(block.label)}</span>` : ''}</div>`);
        // What repeats on every page: its header, footer and number. The tag keeps it from being read aloud.
        else if (block.type === 'aside') out.push(`<p${attributes('aside', block.align)} data-unspoken>${inlineHtml(block.inlines, link)}</p>`);
        else if (block.type === 'note') out.push(`<p${attributes('note')}>${inlineHtml(block.inlines, link)}</p>`);
        else if (block.type === 'table') {
            const row = (cells, tag) => `<tr>${cells.map(cell => `<${tag}>${inlineHtml(cell, link)}</${tag}>`).join('')}</tr>`;
            const body = block.header ? block.rows.slice(1) : block.rows;
            out.push(`<figure${attributes('table', block.plain && 'plain')}><table>${block.header ? `<thead>${row(block.rows[0], 'th')}</thead>` : ''}<tbody>${body.map(cells => row(cells, 'td')).join('')}</tbody></table>${caption}</figure>`);
        } else {
            const share = Math.min(100, Math.round(118 * (block.box.x1 - block.box.x0) / pageWidth(block.page)));
            // The words in a picture stand behind it, unseen, a line each: they are read aloud, found and copied like any others. (A formula is no words.)
            const words = (block.text || []).filter(line => line.trim()), said = words.length && block.kind !== 'formula-picture' ? `<span class="said">\n${words.map(escape).join('\n')}</span>` : '';
            out.push(`<figure${attributes(block.kind, block.ink && 'ink', block.box.side)}><img src="${escape(image(block))}" alt="${said ? '' : escape(words.join(' '))}" style="width: ${share}%"/>${caption}${said}</figure>`);
        }
    }
    closeList(); turnTo(null);
    if (open) out.push('</section>');
    return out.join('\n');
}
