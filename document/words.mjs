// What a printed page has to select and to follow: its words where they stand, and its links. Places and sizes are parts of the
// page's width and height, so they hold at any size it is shown in.
import { multiply } from './geometry.mjs';

/** { words: [[text, x, y, size, long, angle, ends, down]], links: [{ box: [x, y, width, height], url | page }] }; `ends`: its line ends there; `down`: it is written downwards. */
export async function wordsOf(pdf, page) {
    const view = page.getViewport({ scale: 1 }), { width, height } = view, { items, styles } = await page.getTextContent(), round = value => Math.round(1e5 * value) / 1e5;
    const words = items.filter(({ str }) => str?.trim()).map(item => {
        const [a, b, c, d, x, y] = multiply(view.transform, item.transform), style = styles[item.fontName] || {}, size = Math.hypot(c, d), angle = Math.atan2(b, a), up = style.vertical ? 0 : (style.ascent || 0.8) * size, aside = style.vertical ? size / 2 : 0;
        return [item.str, round((x + up * Math.sin(angle) - aside) / width), round((y - up * Math.cos(angle)) / height), round(size / width), round((style.vertical ? item.height : item.width) / width), round(angle), item.hasEOL ? 1 : 0, style.vertical ? 1 : 0];
    });
    const links = [];
    for (const { subtype, rect, url, dest } of await page.getAnnotations({ intent: 'display' })) {
        if (subtype !== 'Link' || !rect) continue;
        const [ax, ay] = view.convertToViewportPoint(rect[0], rect[1]), [bx, by] = view.convertToViewportPoint(rect[2], rect[3]), box = [Math.min(ax, bx) / width, Math.min(ay, by) / height, Math.abs(ax - bx) / width, Math.abs(ay - by) / height].map(round);
        if (/^(?:https?|mailto):/iu.test(url || '')) links.push({ box, url });
        else if (dest) {
            const [ref] = (typeof dest === 'string' ? await pdf.getDestination(dest) : dest) || [], index = Number.isInteger(ref) ? ref : ref ? await pdf.getPageIndex(ref).catch(() => -1) : -1;   // (a link may lead nowhere)
            if (index >= 0) links.push({ box, page: index + 1 });
        }
    }
    return { words, links };
}
