// A PDF file as a document: every page is read once, here.
import { openPdf, drawPage, cut } from './pdf.mjs';
import { lineSize, ownLines, ownLinks, applyLinks, readLigatures, withReadings } from './own.mjs';
import { findRegions, paintedOn } from './regions.mjs';
import { fontsOf } from './fonts.mjs';
import { buildScan } from './scan/build.mjs';
import { isItsText, readingIn } from './scan/file.mjs';
import { DOTS } from './scan/reader.mjs';

async function outlineOf(pdf) {
    const entries = [];
    const visit = async (items, level) => {
        for (const item of items || []) {
            try {
                const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
                if (dest?.[0]) entries.push({ title: item.title.trim(), level, page: typeof dest[0] === 'object' ? await pdf.getPageIndex(dest[0]) + 1 : dest[0] + 1 });
            } catch { /* An entry that leads nowhere is left out. */ }
            await visit(item.items, level + 1);
        }
    };
    await visit(await pdf.getOutline().catch(() => null), 1);
    return entries.filter(entry => entry.title);
}

/** The distances of the text, in ems; every size and side comes from the page itself. */
const MEASURES = { body: 10, pitch: 12, space: 0.75 };

/**
 * Returns { document, images, fonts }: fonts are the files of document.fonts with their `data`; images maps a figure's block id to { data, width, height, type }. A page's words are its own, or those
 * the models read of its picture earlier (scan/). With `own`, the PDF as it was before that reading, a page keeps the text it had.
 */
export async function convertPdf(bytes, { own = null, from = 1, to = Infinity, figures = true, onProgress = () => {} } = {}) {
    const pdf = await openPdf(bytes), before = own && await openPdf(own);
    try {
        const { info } = await pdf.getMetadata(), last = Math.min(to, pdf.numPages), earlier = new Map((await readingIn(pdf) || []).map(page => [page.page, page])), pages = [], sizes = [], used = new Map();
        for (let number = from; number <= last; number += 1) {
            const had = await before?.getPage(number), kept = had && isItsText((await had.getTextContent()).items.map(({ str }) => str || '').join(''), (earlier.get(number)?.lines || []).map(({ text }) => text).join(''));
            const page = kept ? had : await pdf.getPage(number), { width, height } = page.getViewport({ scale: 1 });
            sizes.push({ width, height });
            if (!kept && earlier.has(number)) {
                const read = earlier.get(number);
                pages.push({ ...read, lines: withReadings(read.lines.map(line => ({ ...line, size: lineSize(line) }))) });
            }
            else {
                // A page whose lines lie on their side or on their head is read as if it had been turned upright.
                const letters = [0, 0, 0, 0], flat = page.getViewport({ scale: DOTS });
                let lines = await ownLines(page, flat, used), view = flat;
                for (const line of lines) if (!line.stands) letters[(Math.round(line.turn / (Math.PI / 2)) + 4) % 4] += line.text.length;
                const turn = (4 - letters.indexOf(Math.max(...letters))) % 4;
                if (turn) { view = page.getViewport({ scale: DOTS, rotation: page.rotate + 90 * turn }); lines = await ownLines(page, view, used); }
                applyLinks(lines, await ownLinks(page, view, kept ? before : pdf));
                // A page without a word is shown as it is printed.
                pages.push({ page: number, width: view.width, height: view.height, lines, painted: await paintedOn(page, view), turn, regions: lines.length ? [] : [{ label: 'image', box: [0, 0, view.width, view.height] }] });
            }
            page.cleanup();
            onProgress({ stage: 'read', done: number - from + 1, total: last - from + 1 });
        }
        const titles = await outlineOf(pdf), native = pages.filter(({ painted, lines }) => painted && lines.length);
        readLigatures(native, titles);
        findRegions(native);
        const { blocks } = buildScan(pages), read = new Map(pages.map((page, i) => [page.page, { ...page, size: sizes[i] }]));
        blocks.forEach((block, i) => {
            const { width, height, turn = 0, size } = read.get(block.page), { x0, y0, x1, y1 } = block.box;
            // Back to where it lies in the file: a quarter turn makes (x, y) of the page (height - y, x).
            const [a, b, c, d] = [[x0, y0, x1, y1], [y0, width - x1, y1, width - x0], [width - x1, height - y1, width - x0, height - y0], [height - y1, x0, height - y0, x1]][turn], by = size.width / (turn % 2 ? height : width);
            block.box = { x0: a * by, y0: b * by, x1: c * by, y1: d * by };
            if (block.grid) block.grid = { ...block.grid, tracks: block.grid.tracks.map(track => track * by) };
            if (turn && block.type === 'figure') block.lying = -90 * turn;
            block.start = blocks[i - 1]?.page !== block.page;   // every page of the file begins a page of its own
        });
        const outline = titles.filter(({ page }) => page >= from && page <= last).map(entry => ({ ...entry, block: blocks.find(({ page }) => page >= entry.page)?.id }));
        const headings = blocks.filter(({ type }) => type === 'heading').map(({ inlines, page, level, id }) => ({ title: inlines.map(({ text }) => text).join('').trim(), page, level, block: id }));
        // (An outline with an entry for every page names pages, not chapters.)
        const document = { blocks, contents: (outline.length && outline.length < 0.9 * sizes.length || !headings.length ? outline : headings).filter(({ block }) => block), measures: MEASURES, pages: sizes };
        document.title = info?.Title || '';
        const fonts = fontsOf(blocks, used);
        document.fonts = fonts.map(({ data, ...font }) => font);
        const images = new Map();
        if (figures) for (const [number, blocks] of Map.groupBy(document.blocks.filter(block => block.type === 'figure'), block => block.page)) {
            const page = await pdf.getPage(number), drawn = await drawPage(page);
            for (const block of blocks) {
                images.set(block.id, await cut(drawn, block));
            }
            page.cleanup();
        }
        return { document, images, fonts };
    } finally { await Promise.all([pdf, before].map(file => file?.loadingTask.destroy())); }
}
