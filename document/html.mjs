// The document as clean HTML: the same markup for the reader and the EPUB.
import katex from 'katex';

export const escape = value => String(value).toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/gu, '')
    .replace(/[&<>"]/gu, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);

/** Whether `latex` sets one thing above, under or at the foot of another, which plain words cannot. */
export const binds = latex => /<(?:msu[bp]|msubsup|munder|mover|munderover|mfrac|msqrt|mroot)>(?!<mrow><\/mrow>)/u.test(katex.renderToString(latex, { output: 'mathml', throwOnError: false, trust: false }));
/** The letters and signs `latex` sets, in a row; null when it cannot be set at all. */
export const setText = latex => { try { return katex.renderToString(latex, { output: 'mathml', throwOnError: true, trust: false }).replace(/<annotation.*?<\/annotation>|<[^>]*>/gsu, '').replace(/&(lt|gt|amp);/gu, (_, sign) => ({ lt: '<', gt: '>', amp: '&' })[sign]); } catch { return null; } };

/** KaTeX puts whole expressions into <mi> and <mo>, which only hold letters: a browser then sets what stands under them beside them. */
function grouped(mathml) {
    const open = [];
    return mathml.replace(/<(\/?)(mi|mo)\b[^>]*>(?=(<(?!\/))?)/gu, (tag, close, name, inside) => {
        if (close) return `</${open.pop()}>`;
        open.push(inside ? 'mrow' : name);
        return inside ? '<mrow>' : tag;
    });
}
const math = (latex, displayMode, text) => {
    try { return grouped(katex.renderToString(latex, { output: 'mathml', displayMode, throwOnError: true, trust: false })); }
    catch { return `<span>${escape(text || latex)}</span>`; }
};

const inlineHtml = (inlines, link) => inlines.map(run => {
    if (run.br) return '<br/>';
    if (run.latex) return math(run.latex, false, run.text);
    let html = escape(run.text);
    if (run.face) html = `<span data-face="${run.face}">${html}</span>`;
    if (run.ruby) html = `<ruby>${html}<rt>${escape(run.ruby)}</rt></ruby>`;
    if (run.mono) html = `<code>${html}</code>`;
    if (run.caps) html = `<span class="caps">${html}</span>`;
    if (run.italic) html = `<i>${html}</i>`;
    if (run.bold) html = `<b>${html}</b>`;
    if (run.colour) html = `<span class="tint" style="--tint: ${escape(run.colour)}">${html}</span>`;
    if (run.tracking) html = `<span style="letter-spacing: ${run.tracking}em">${html}</span>`;
    if (run.script) html = `<${run.script}>${html}</${run.script}>`;
    const href = run.href || run.page && link(run.page);
    const external = run.href && /^(?:https?|mailto):/iu.test(run.href) ? ' target="_blank" rel="noopener noreferrer"' : '';
    return href ? `<a href="${escape(href)}"${external}>${html}</a>` : html;
}).join('');

/** @param image (block) => the address of a figure's picture; @param link (page) => the address of a page; @param placed whether the words of a picture stand where they are printed in it */
export function documentHtml(blocks, { image, link = page => `#page-${page}`, usualSpace = 0, placed = false,
    grids = new Map(blocks.filter(block => block.grid).map(block => [block.colGroup, block.grid])) } = {}) {
    const out = [], rounded = value => Math.round(100 * value) / 100;
    let list = null, open = false, way = null, colGroup = null, column = null;
    const closeList = () => { while (list) { out.push('</li></ul>'); list = list.up; } };
    const turnTo = next => { if (next === way) return; closeList(); if (way) out.push('</div>'); if (next) out.push(`<div class="way ${next}">`); way = next; };   // words stand as they do on the printed page
    const setColumn = ({ colGroup: nextGroup = null, column: nextCol = null }) => {
        if (nextGroup === colGroup && nextCol === column) return;
        closeList();
        if (column !== null) out.push('</div>');
        if (colGroup !== null && nextGroup !== colGroup) out.push('</div>');
        if (nextGroup !== null && nextGroup !== colGroup) {
            const { tracks, rtl, inset } = grids.get(nextGroup);
            const widths = tracks.map(width => `minmax(min-content, ${Math.max(0, width)}fr)`).join(' ');
            out.push(`<div class="columns"${rtl ? ' dir="rtl"' : ''} style="grid-template-columns: ${widths}; margin-inline: ${(rtl ? inset.toReversed() : inset).map(side => `${side}%`).join(' ')}">`);
        }
        if (nextCol !== null) {
            const end = grids.get(nextGroup)?.align?.[nextCol - 1] === 'end';
            out.push(`<div class="column" style="grid-column: ${2 * nextCol - 1}${end ? '; align-self: end' : ''}">`);
        }
        colGroup = nextGroup; column = nextCol;
    };
    for (const block of blocks) {
        const attributes = (...classes) => {
            const said = [...(block.inlines || []), ...(block.rows?.flat(2) || [])].map(run => run.text).join(''), rtl = (said.match(/[\u0590-\u08ff\ufb1d-\ufefc]/gu)?.length || 0) > said.length / 3;
            const names = [...classes, block.tilt && 'tilted'].filter(Boolean).join(' ');
            // The book's own sizes and distances, in ems; an element's em is its own size.
            const size = block.size || 1, ems = value => Math.round(value / size * 100) / 100;
            const style = [(size !== 1 || block.type === 'heading') && `font-size: ${size}em`,
                block.lineHeight && `line-height: ${ems(block.lineHeight)}em; margin-block-start: ${ems(block.space)}em`,
                !block.lineHeight && block.space && !(block.type === 'paragraph' && !block.start && block.space === usualSpace) && `margin-block-start: ${ems(block.space)}em`,
                block.share && `${block.type === 'table' ? 'min-width' : 'width'}: ${block.share[1]}%; margin-left: ${block.share[0]}%; margin-right: auto`,
                block.type === 'entry' && block.inset[0] && `margin-inline-start: ${block.inset[0]}em`,
                // As far in as it is printed, and on a narrower page no further than that share of it.
                block.left && `margin-inline-start: ${block.leftPct ? `min(${ems(block.left)}em, ${block.leftPct}%)` : `${ems(block.left)}em`}`,
                block.type === 'paragraph' && block.indent && `text-indent: ${ems(block.indent)}em${block.indent < 0 ? `; padding-inline-start: ${ems(-block.indent)}em` : ''}`,
                block.tilt && `--tilt: ${block.tilt}deg; width: ${ems(block.room[0])}em; height: ${ems(block.room[1])}em`].filter(Boolean).join('; ');
            return `${rtl ? ' dir="rtl"' : ''} id="${block.id}" data-page="${block.page}"${names ? ` class="${names}"` : ''}${style ? ` style="${style}"` : ''}`;
        };
        if (block.start || !open) {
            closeList(); setColumn({}); turnTo(null);
            if (open) out.push('</section>');
            out.push(`<section class="leaf"${block.leaf ? ` style="min-height: ${block.leaf}em"` : ''}>`);
            open = true;
        }
        setColumn(block.column ? block : {});
        turnTo(block.way || null);
        if (block.type === 'item') {
            while (list && block.depth < list.depth - 6) { out.push('</li></ul>'); list = list.up; }
            if (!list || block.depth > list.depth + 6) { out.push(/[\u0590-\u08ff]/u.test(block.inlines[0]?.text) ? '<ul dir="rtl">' : '<ul>'); list = { depth: block.depth, up: list }; } else out.push('</li>');
            out.push(`<li${attributes()}><span class="marker">${escape(block.marker)}</span> ${inlineHtml(block.inlines, link)}`);
            continue;
        }
        closeList();
        const said = block.tilt ? `<span>${inlineHtml(block.inlines, link)}</span>` : block.inlines && inlineHtml(block.inlines, link);
        if (block.type === 'heading') out.push(`<h${block.level}${attributes(block.align)}>${said}</h${block.level}>`);
        else if (block.type === 'paragraph') {
            out.push(`<p${attributes(block.align, block.goesOn && 'goes-on', block.lying && `lying-${block.lying}`)}>${said}</p>`);
        } else if (block.type === 'entry') {
            const inner = `<span>${inlineHtml(block.inlines, link)}</span><span class="dots"></span><span>${escape(block.number)}</span>`;
            out.push(`<p${attributes('entry')}>${block.target ? `<a href="${escape(link(block.target))}">${inner}</a>` : inner}</p>`);
        } else if (block.type === 'code') out.push(`<pre${attributes()}>${inlineHtml(block.inlines, link)}</pre>`);
        else if (block.type === 'formula') out.push(`<div${attributes('formula')}>${math(block.latex, true, block.text)}${block.label ? `<span class="label">${escape(block.label)}</span>` : ''}</div>`);
        // What repeats on every page: its header, footer and number. The tag keeps it from being read aloud.
        else if (block.type === 'aside') out.push(`<p${attributes('aside', block.align)} data-unspoken="">${said}</p>`);
        else if (block.type === 'note') out.push(`<p${attributes('note')}>${inlineHtml(block.inlines, link)}</p>`);
        else if (block.type === 'table') {
            const row = (cells, tag) => `<tr>${cells.map(cell => `<${tag}>${inlineHtml(cell, link)}</${tag}>`).join('')}</tr>`;
            const body = block.header ? block.rows.slice(1) : block.rows;
            out.push(`<figure${attributes('table', block.plain ? 'plain' : 'ruled')}><table>${block.header ? `<thead>${row(block.rows[0], 'th')}</thead>` : ''}<tbody>${body.map(cells => row(cells, 'td')).join('')}</tbody></table></figure>`);
        } else {
            // The words in a picture stand behind it, unseen, a line each: they are read aloud, found and copied like any others. (A formula is no words.)
            const words = (block.text || []).filter(line => line.trim()), unseen = words.length && block.kind !== 'formula-picture', { x0, x1, y0, y1 } = block.box || {}, high = (y1 - y0) / (x1 - x0), there = placed && !block.lying && block.places;
            /** A line with each word where it is printed, as large as its place lets it be. */
            const set = (line, places) => { let at = 0; return places.map(([from, to, left, top, wide, tall]) => { const before = line.slice(at, from); at = to; return `${escape(before)}<span style="left: ${rounded(100 * left)}%; top: ${rounded(100 * top)}%; font-size: ${rounded(100 * Math.min(tall * high, wide / (0.6 * (to - from))))}cqw">${escape(line.slice(from, to))}</span>`; }).join('') + escape(line.slice(at)); };
            const lines = there ? block.text.flatMap((line, i) => line.trim() ? [set(line, block.places[i])] : []) : words.map(escape), said = unseen ? `<span class="said${there ? ' placed' : ''}">\n${lines.join('\n')}</span>` : '';
            out.push(`<figure${attributes(block.kind)}><img src="${escape(image(block))}" alt="${said ? '' : escape(words.join(' '))}" />${said}</figure>`);
        }
    }
    closeList(); setColumn({}); turnTo(null);
    if (open) out.push('</section>');
    return out.join('\n');
}
