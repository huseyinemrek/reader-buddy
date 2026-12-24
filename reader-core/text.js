// Letters and ranges inside an element, counted over its text.
const textNodes = element => { const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode); return nodes; };

/** The range from letter `from` to letter `to`. Takes time with the element's text nodes. */
export function rangeOf(element, from, to = from + 1) {
    const range = document.createRange();
    range.selectNodeContents(element);
    let at = 0, begun = false;
    for (const node of textNodes(element)) {
        const end = at + node.length;
        if (!begun && from < end) { range.setStart(node, Math.max(0, from - at)); begun = true; }
        if (begun && to <= end) { range.setEnd(node, Math.max(0, to - at)); break; }
        at = end;
    }
    return range;
}
/** How many letters of `element` stand before a point in it. */
export function letterAt(element, node, offset) {
    const before = document.createRange();
    before.selectNodeContents(element);
    before.setEnd(node, offset);
    return before.toString().length;
}
/** Colours ranges without touching the page; `kind` is a ::highlight() name of the style sheet. */
export function light(kind, ranges = []) {
    if (!globalThis.CSS?.highlights) return;
    if (ranges.length) CSS.highlights.set(kind, new Highlight(...ranges)); else CSS.highlights.delete(kind);
}
export const follows = (element, other) => Boolean(element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
