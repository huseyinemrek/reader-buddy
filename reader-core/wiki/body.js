// Shows the body of a wiki page, which a model wrote and designed: in a shadow tree of its own, so that its styles stay inside, with
// nothing that runs or loads anything, and only what the reader may already know.
import { h } from '../ui.js';
import LOOK from './body.css?inline';
import { numbersOf } from './parts.js';

const HTML = new Set('a abbr article aside b bdi blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i ins kbd li main mark nav ol p pre q rp rt ruby s samp section slot small span strong style sub summary sup table tbody td tfoot th thead time tr u ul var wbr'.split(' '));
const SVG = new Set('svg g path rect circle ellipse line polyline polygon text tspan textPath defs marker linearGradient radialGradient stop clipPath mask pattern filter feGaussianBlur feOffset feMerge feMergeNode feBlend feColorMatrix feFlood feComposite use symbol title desc'.split(' '));
const HEADING = /^H[1-6]$/u, SILENT = 'h1, h2, h3, h4, h5, h6, caption, figcaption, summary, details, svg *', AFTER = 'pre, svg, table, ul, ol, dl, hr';
const ENDS = /url\((?!\s*["']?#)|image-set\(|src\(|@import|@font-face|expression\(/giu;

/** Styles that load nothing. A sign may be written as its number, so they are looked at with those read. */
function calm(css) {
    const read = css.replace(/\\(?:([\da-f]{1,6})\s?|(.))/giu, (_, code, sign) => code ? String.fromCodePoint(Math.min(0x10ffff, Number.parseInt(code, 16))) : sign);
    return read.search(ENDS) < 0 ? css : read.replace(ENDS, what => what.startsWith('@') ? '@none' : 'none(');
}
/** Takes out of the tree what is not on the lists above. */
function clean(root) {
    for (const element of [...root.querySelectorAll('*')]) {
        const drawing = element.namespaceURI === 'http://www.w3.org/2000/svg';
        if (!(drawing ? SVG : HTML).has(element.localName)) { if (/^(?:html|body|font|center)$/u.test(element.localName)) element.replaceWith(...element.childNodes); else element.remove(); continue; }
        for (const { name, value } of [...element.attributes]) {
            if (/^on/iu.test(name) || /^(?:src|srcset|action|formaction|background|poster|slot|part)$/iu.test(name) || /href$/iu.test(name) && !value.startsWith('#')) element.removeAttribute(name);
            else if (ENDS.test(value) || name === 'style') element.setAttribute(name, calm(value));
            ENDS.lastIndex = 0;
        }
        if (element.localName === 'style') element.textContent = calm(element.textContent);
    }
}

/**
 * Takes out what is further on than the reader. A piece with numbers (`data-from`) stands once all its passages have been read
 * (`isRead(number)`, undefined for a number nobody knows); a heading without numbers once something of its part does, and anything else
 * without numbers together with the next piece that has some. The introduction stands always.
 */
function openUp(root, isRead) {
    const found = [], holders = [];
    (function sift(node, told) {
        for (const child of [...node.childNodes]) {
            const element = child.nodeType === 1;
            if (!element && !child.textContent.trim() || element && child.matches('style, slot, nav, br, hr, wbr')) continue;
            const from = element ? numbersOf(child.dataset.from).filter(number => isRead(number) !== undefined) : [], more = element && child.querySelector('[data-from], .lead, slot');
            if (from.length) { found.push({ node: child, open: from.every(isRead) }); sift(child, true); }
            else if (told || element && child.matches('.lead')) { if (more) sift(child, true); }
            else if (more) { holders.push(child); sift(child, false); }
            else found.push({ node: child, loose: true });
        }
    })(root, false);
    const pieces = found.filter(({ loose }) => !loose), rank = ({ node }) => HEADING.test(node.tagName) ? Number(node.tagName[1]) : 9;
    for (const [i, one] of found.entries()) if (one.loose) {
        const later = found.slice(i + 1), end = later.findIndex(other => rank(other) <= rank(one)), part = (rank(one) < 9 && end >= 0 ? later.slice(0, end) : later).filter(({ loose }) => !loose);
        one.open = rank(one) < 9 ? part.some(({ open }) => open) : Boolean((part[0] || pieces.at(-1))?.open);
    }
    for (const { node, open } of found) if (!open) node.remove();
    for (const holder of holders.reverse()) if (!holder.querySelector('.lead, slot') && !found.some(({ node, open }) => open && holder.contains(node))) holder.remove();
    for (const link of root.querySelectorAll('a[href^="#"]')) if (!root.querySelector(`#${CSS.escape(decodeURIComponent(link.getAttribute('href').slice(1)))}`)) (link.closest('li') || link).remove();
    for (const list of root.querySelectorAll('nav')) if (!list.textContent.trim()) list.remove();
}

/**
 * The body as an element. `link(text, linked)` gives a text with its links, `source(numbers)` { mark, evidence } for the passages of a
 * piece, `slots` { picture, talk } the elements of the app that stand in the page.
 */
export function drawBody(html, { isRead, link, source, slots }) {
    const page = new DOMParser().parseFromString(`<body>${html}`, 'text/html').body, host = h('div', {}), root = host.attachShadow({ mode: 'open' });
    clean(page);
    const given = Object.entries(slots).filter(([, element]) => element);
    for (const slot of page.querySelectorAll('slot')) if (!slots[slot.name] || page.querySelector(`slot[name="${slot.name}"]`) !== slot) slot.remove();
    for (const [name, element] of given) {
        if (!page.querySelector(`slot[name="${name}"]`)) {
            if (!page.querySelector('.infobox')) page.prepend(h('aside', { class: 'infobox' }));
            page.querySelector('.infobox')[name === 'picture' ? 'prepend' : 'append'](h('slot', { name }));
        }
        element.slot = name; host.append(element);
    }
    openUp(page, isRead);
    const linked = new Map(), texts = document.createTreeWalker(page, NodeFilter.SHOW_TEXT), nodes = [];
    while (texts.nextNode()) if (texts.currentNode.data.trim() && !texts.currentNode.parentElement.closest('a, code, pre, style, svg')) nodes.push(texts.currentNode);
    for (const node of nodes) {
        const part = node.parentElement.closest('section, aside, .lead') || page;
        if (!linked.has(part)) linked.set(part, new Set());
        node.replaceWith(...link(node.data, linked.get(part)));
    }
    for (const piece of page.querySelectorAll('[data-from]')) if (!piece.matches(SILENT)) {
        const told = source(numbersOf(piece.dataset.from)), home = piece.matches('tr') ? piece.lastElementChild : piece;
        if (!told || !home) continue;
        if (piece.matches(AFTER)) piece.after(told.mark); else home.append(' ', told.mark);
        told.mark.addEventListener('click', () => { if (told.evidence.isConnected) told.evidence.remove(); else (home.closest('p, blockquote') || told.mark).after(told.evidence); told.mark.setAttribute('aria-expanded', String(told.evidence.isConnected)); });
    }
    root.append(h('style', {}, LOOK), ...page.childNodes);
    root.addEventListener('click', event => {
        const to = event.target.closest?.('a[href^="#"]:not(.link)');
        if (!to) return;
        event.preventDefault();
        root.getElementById(decodeURIComponent(to.getAttribute('href').slice(1)))?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    return host;
}
