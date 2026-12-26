// An EPUB or HTML book's chapters as sanitized reader sections, built across frames without blocking the UI.
import { h, open } from './ui.js';
import { fetchText } from '../frontend/src/services/api.js';
import { t } from '../frontend/src/i18n/index.js';

const UNWANTED = 'script, iframe, object, embed, form, link, meta, base, style, title, audio, video, source, foreignObject, animate, set';
const TEXTS = 'p, h1, h2, h3, h4, h5, h6, li, dt, dd, blockquote, pre, td, th, figcaption, div, img, svg, hr';
const AT_STRIP = /@(?:charset|namespace)[^;]*;|@page[^{]*\{[^}]*\}/giu;
const AT_IMPORT = /@import\s+(?:url\(\s*)?['"]?([^'")\s]+)['"]?\s*\)?[^;]*;/giu;
const FACE = /@font-face\s*\{[^}]*\}/giu;
const KEYFRAMES = /@(?:-webkit-)?keyframes\s+[\w-]+\s*\{(?:[^{}]*|\{[^}]*\})*\}/giu;
const VOID_ELEMENTS = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/iu;
const XHTML_HINT = /^\s*(?:<\?xml|<!DOCTYPE[^>]*>\s*<html[^>]*xmlns\s*=\s*["']http:\/\/www\.w3\.org\/1999\/xhtml)|<html[^>]*xmlns\s*=\s*["']http:\/\/www\.w3\.org\/1999\/xhtml/iu;
const XLINK = 'http://www.w3.org/1999/xlink';
const FOOTNOTE_TYPES = /\b(?:footnote|endnote|rearnote|doc-footnote|doc-endnote)\b/iu;
const NOTEREF_TYPES = /\b(?:noteref|doc-noteref)\b/iu;
const VERTICAL_MODE = /writing-mode\s*:\s*(vertical-rl|vertical-lr|sideways-rl|sideways-lr)/iu;
const FRAME_BUDGET_MS = 10;
const ABSOLUTE_SIZES = { 'xx-small': 0.5625, 'x-small': 0.625, small: 0.8125, medium: 1, large: 1.125, 'x-large': 1.5, 'xx-large': 2, 'xxx-large': 3 };

const now = () => globalThis.performance?.now?.() ?? Date.now();
const yieldToFrame = () => new Promise(resolve => (typeof requestAnimationFrame === 'function' && !document.hidden) ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 0));

function normalizeFontSize(value) {
    const keyword = value.trim().toLowerCase();
    if (Object.hasOwn(ABSOLUTE_SIZES, keyword)) return `calc(var(--size) * ${ABSOLUTE_SIZES[keyword]})`;
    return value.replace(/([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|rem)(?![\w-])/giu, (match, amount, unit) => {
        const scale = unit.toLowerCase() === 'pt' ? 1 / 12 : unit.toLowerCase() === 'rem' ? 1 : 1 / 16;
        const ratio = Number(amount) * scale;
        return Number.isFinite(ratio) ? `calc(var(--size) * ${Number(ratio.toFixed(6))})` : match;
    });
}

/** Parses XHTML strictly when valid, falling back to HTML after closing non-void self-closed tags. */
function parseBookHtml(source) {
    const text = String(source ?? '');
    if (XHTML_HINT.test(text)) {
        const xml = new DOMParser().parseFromString(text, 'application/xhtml+xml');
        if (xml.body && !xml.getElementsByTagName('parsererror').length) return xml;
    }
    const closed = text.replace(/<([a-zA-Z][\w:.-]*)((?:\s+[^<>"'/=\s]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*\/>/gu,
        (match, tag, attrs) => VOID_ELEMENTS.test(tag) ? match : `<${tag}${attrs}></${tag}>`);
    return new DOMParser().parseFromString(closed, 'text/html');
}

function viewportSize(doc) {
    const content = doc.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';
    const width = Number(/\bwidth\s*=\s*(\d+(?:\.\d+)?)/iu.exec(content)?.[1]);
    const height = Number(/\bheight\s*=\s*(\d+(?:\.\d+)?)/iu.exec(content)?.[1]);
    return width > 0 && height > 0 ? { width, height } : null;
}

const isFootnoteEl = el => FOOTNOTE_TYPES.test(`${el.getAttribute('epub:type') || ''} ${el.getAttribute('role') || ''}`);

function markFootnotes(section) {
    for (const element of section.querySelectorAll('[id]')) if (isFootnoteEl(element)) { element.dataset.footnote = ''; element.classList.add('epub-footnote'); }
    for (const link of section.querySelectorAll('a[href^="#"]')) {
        const targetId = link.getAttribute('href').slice(1);
        const target = targetId && section.querySelector(`[id="${CSS.escape(targetId)}"]`);
        if (NOTEREF_TYPES.test(`${link.getAttribute('epub:type') || ''} ${link.getAttribute('role') || ''}`) || target?.hasAttribute('data-footnote') || target?.matches('aside, .footnote')) {
            link.dataset.noteref = '';
        }
    }
}

function showFootnote(target) {
    const clone = target.cloneNode(true);
    clone.removeAttribute('id');
    for (const child of clone.querySelectorAll('[id]')) child.removeAttribute('id');
    const body = h('div', { class: 'epub-footnote-dialog' });
    body.append(clone);
    return open(t('bookObject.footnote'), body);
}

/** Opens internal footnote links in a modal without moving the reader's place. */
export function installFootnotes(root, { signal } = {}) {
    const onClick = event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest?.('a[href^="#"]');
        if (!link || !root.contains(link)) return;
        let id = link.getAttribute('href').slice(1);
        try { id = decodeURIComponent(id); } catch { return; }
        const target = root.ownerDocument.getElementById(id);
        if (!target || !root.contains(target) || target.matches('section.chapter')) return;
        if (!(link.hasAttribute('data-noteref') || target.hasAttribute('data-footnote') || isFootnoteEl(target) || target.matches('aside, .footnote'))) return;
        event.preventDefault(); event.stopPropagation(); showFootnote(target);
    };
    root.addEventListener('click', onClick, { capture: true, signal });
    return () => root.removeEventListener('click', onClick, { capture: true });
}

/** A list's number stands just before its item, so a first line pulled back would lie on it: the whole item moves back instead. */
export function clearMarkers(root) {
    for (const item of root.querySelectorAll('li')) {   // one after another: an inner item inherits what its outer one is given here
        const style = getComputedStyle(item), indent = parseFloat(style.textIndent);
        if (!(indent < 0) || style.listStyleType === 'none' || style.listStylePosition !== 'outside') continue;
        item.style.setProperty('margin-inline-start', `${(parseFloat(style.marginInlineStart) + indent) / parseFloat(style.fontSize)}em`, 'important');
        item.style.setProperty('text-indent', '0', 'important');
    }
}

function markImageBlocks(section) {
    for (const element of section.querySelectorAll('div, p, figure')) {
        if (!element.textContent.trim() && element.querySelectorAll('img').length === 1 && !element.querySelector('svg, hr, table')) element.dataset.readerImageBlock = '';
    }
    for (const image of section.querySelectorAll('img')) {
        if (!image.closest('[data-reader-image-block]') && image.parentElement?.matches('section, div, a') &&
            ![...image.parentElement.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) image.dataset.readerImageBlock = '';
        image.addEventListener('error', () => { image.dataset.assetFailed = 'true'; image.setAttribute('aria-label', t('bookErrors.imageFailed')); }, { once: true });
    }
}

export async function readChapters(id, content, { signal, onProgress } = {}) {
    const { chapters = [], direction: bookDirection = 'default', layout: bookLayout = 'reflowable', chapterMeta = [] } = content || {};
    const files = `/api/books/${id}/files/`;
    const address = (base, link) => {
        const url = new URL(link, `http://book/${base.split('/').map(encodeURIComponent).join('/')}`);
        return url.host === 'book' ? { file: decodeURIComponent(url.pathname.slice(1)), hash: url.hash.slice(1) } : null;
    };
    const local = file => files + file.split('/').map(encodeURIComponent).join('/');
    const index = new Map(chapters.map(({ file }, i) => [file, i]));
    const sheets = new Map(), blocks = [], sections = [];
    let missing = 0;

    const reworkCss = (css, base) => css.replace(AT_STRIP, '').replace(/url\(\s*(['"]?)(.*?)\1\s*\)/giu, (whole, _, link) => {
        if (/^(?:data:|#)/iu.test(link)) return whole;
        try { const found = address(base, link); return found ? `url("${local(found.file)}")` : 'url("")'; } catch { return 'url("")'; }
    });
    const loadSheet = (key, inlineCss, seen = new Set()) => {
        if (seen.has(key)) return Promise.resolve('');
        const nextSeen = new Set([...seen, key]);
        const raw = inlineCss !== undefined ? Promise.resolve(inlineCss) : fetchText(local(key), { signal }).catch(() => '');
        return raw.then(async css => {
            let text = css;
            for (const match of [...text.matchAll(AT_IMPORT)]) {
                let imported = '';
                try { const found = address(key, match[1]); if (found) imported = await loadSheet(found.file, undefined, nextSeen); }
                catch { /* Missing imported stylesheet should not break the chapter. */ }
                text = text.replace(match[0], imported);
            }
            return reworkCss(text, key);
        });
    };

    let sliceStart = now();
    for (let n = 0; n < chapters.length; n += 1) {
        signal?.throwIfAborted();
        const { file, xhtml } = chapters[n], meta = chapterMeta[n] || {};
        if (!xhtml || meta.missing) {
            missing += 1;
            const empty = h('section', { class: 'leaf chapter missing', id: String(n), 'data-missing': 'true' },
                h('p', { class: 'missing-chapter', role: 'status' }, t('bookObject.missingChapter')));
            sections.push(empty); blocks.push(empty.firstChild); onProgress?.(n + 1, chapters.length);
            continue;
        }
        const page = parseBookHtml(xhtml), names = [];
        let chapterCss = '';
        for (const style of page.querySelectorAll('link[rel~="stylesheet"], style')) {
            const isInline = style.localName === 'style';
            let key = isInline ? `inline ${n} ${names.length}` : null;
            if (!isInline) try { key = address(file, style.getAttribute('href') || '')?.file; } catch { key = null; }
            if (!key) continue;
            if (isInline) chapterCss += style.textContent;
            if (!sheets.has(key)) sheets.set(key, { name: `s${sheets.size}`, css: loadSheet(key, isInline ? style.textContent : undefined) });
            names.push(sheets.get(key).name);
        }
        const body = document.importNode(page.body || page.documentElement, true), htmlEl = page.documentElement;
        // Which way pages turn is not which way letters run (Japanese turns to the right and is written to the right): then the letters tell.
        const dir = (body.getAttribute('dir') || htmlEl?.getAttribute('dir') || (bookDirection === 'rtl' ? 'auto' : '')).toLowerCase();
        const lang = body.getAttribute('lang') || htmlEl?.getAttribute('lang') || htmlEl?.getAttribute('xml:lang') || '';
        const writingMode = VERTICAL_MODE.exec(`${body.getAttribute('style') || ''} ${htmlEl?.getAttribute('style') || ''} ${chapterCss}`)?.[1]?.toLowerCase() || '';
        const fixed = (meta.layout || bookLayout) === 'pre-paginated', fixedSize = fixed ? viewportSize(page) : null;

        for (const element of body.querySelectorAll(UNWANTED)) element.remove();
        for (const element of body.querySelectorAll('*')) {
            for (const { name, value } of [...element.attributes]) {
                if (/^on|^data-block$|^srcset$|^ping$/iu.test(name) || /^\s*(?:javascript|vbscript):/iu.test(value)) element.removeAttribute(name);
            }
            const fontSize = element.hasAttribute('style') && element.style?.getPropertyValue?.('font-size');
            if (fontSize) element.style.setProperty('font-size', normalizeFontSize(fontSize), element.style.getPropertyPriority('font-size'));
            if (element.id) element.id = `${n}~${element.id}`;
            for (const name of ['src', 'href', 'xlink:href']) {
                const link = element.getAttribute(name);
                if (!link || /^data:/iu.test(link)) continue;
                let found = null;
                try { found = address(file, link); } catch { element.removeAttribute(name); continue; }
                if (element.localName !== 'a') {
                    if (found) { if (name === 'xlink:href') element.setAttributeNS(XLINK, name, local(found.file)); else element.setAttribute(name, local(found.file)); }
                    else element.removeAttribute(name);
                } else if (!found) {
                    if (/^(?:https?|mailto):/iu.test(link)) { element.target = '_blank'; element.rel = 'noopener noreferrer'; } else element.removeAttribute(name);
                } else if (index.has(found.file)) element.setAttribute('href', `#${index.get(found.file)}${found.hash ? `~${found.hash}` : ''}`);
                else if (link.startsWith('#')) element.setAttribute('href', `#${n}~${link.slice(1)}`);
                else element.removeAttribute(name);
            }
        }
        const section = h('section', {
            class: ['leaf chapter', ...names, body.className, fixed ? 'pre-paginated' : '', writingMode ? 'vertical' : ''].filter(Boolean).join(' '),
            id: String(n), dir: ['rtl', 'ltr', 'auto'].includes(dir) ? dir : undefined, lang: lang || undefined, 'data-index': String(n),
            'data-direction': dir === 'rtl' || dir === 'ltr' ? dir : undefined, 'data-writing-mode': writingMode || undefined,
            'data-reader-layout-type': fixed ? 'pre-paginated' : undefined
        });
        if (fixedSize) { section.style.setProperty('--page-width', `${fixedSize.width}px`); section.style.setProperty('--page-height', `${fixedSize.height}px`); }
        section.append(...body.childNodes);
        markFootnotes(section); markImageBlocks(section);
        let count = 0;
        for (const element of section.querySelectorAll(TEXTS)) {
            const holds = element.matches('img, svg, hr') || [...element.childNodes].some(node =>
                node.nodeType === 3 ? node.data.trim() : node.nodeType === 1 && !node.matches(TEXTS) && !node.querySelector?.(TEXTS) && node.textContent.trim());
            if (!holds || element.parentElement?.closest('[data-block]')) continue;
            element.dataset.block = `e${n}-${count += 1}`; blocks.push(element);
        }
        sections.push(section); onProgress?.(n + 1, chapters.length);
        if (now() - sliceStart >= FRAME_BUDGET_MS && n + 1 < chapters.length) { await yieldToFrame(); sliceStart = now(); }
    }
    const styles = await Promise.all([...sheets.values()].map(async ({ name, css }) => {
        const text = await css, faces = text.match(FACE)?.join('\n') || '', frames = text.match(KEYFRAMES)?.join('\n') || '';
        const scoped = text.replace(FACE, '').replace(KEYFRAMES, '').replace(/(^|[{},])(\s*)(?:html|body)(?=[\s,{.#:])/giu, '$1$2:scope');
        return `${[faces, frames].filter(Boolean).join('\n')}\n@scope (.${name}) {\n${scoped}\n}`;
    }));
    return { sections, blocks, style: styles.join('\n'), missing, direction: bookDirection, layout: bookLayout };
}
