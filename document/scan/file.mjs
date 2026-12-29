// The PDF a reading is kept in: the pages as they were, their words behind the pictures so that any viewer finds them, and
// everything the models said (reader.py) attached, from which the document is built.
import { PDFArray, PDFDocument, PDFHexString, PDFName } from 'pdf-lib';

const NAME = 'ink-scan.json', CMAP = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Letters def /CMapType 2 def
1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <0000> <FFFF> <0000> endbfrange endcmap end end`;
const codes = text => [...Array(text.length)].map((_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('');

/** What was read of a PDF earlier: [{ page, width, height, lines, regions }], or null. `pdf` is one of PDF.js. */
export async function readingIn(pdf) {
    const [id] = [...await pdf.getAttachments() || []].find(([, { filename }]) => filename === NAME) || [];
    if (id === undefined) return null;
    const kept = await pdf.getAttachmentContent(id), bytes = kept?.content || kept;
    if (!bytes?.length) throw new Error('The reading kept in this PDF cannot be opened.');   // never fall back on guessing in silence
    return JSON.parse(new TextDecoder().decode(bytes));
}

/** Whether the words a page had are its text. On a scan they may be no more than somebody's notes: then most of what was read there is not among them. */
export const isItsText = (own, read) => { const letters = text => text.replace(/\s+/gu, '').length; return letters(own) > 0 && 2 * letters(own) >= letters(read); };

/** `toPage(number)` turns a point of a page's picture into one of the page. Gives the bytes of the PDF. */
export async function writeReading(source, pages, toPage) {
    const document = await PDFDocument.load(source, { updateMetadata: false }), { context } = document;
    // A font without letters: the words are found and copied, and nothing is drawn.
    const inner = context.register(context.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'Letters', CIDSystemInfo: { Registry: PDFHexString.fromText('Adobe'), Ordering: PDFHexString.fromText('Identity'), Supplement: 0 }, DW: 500, FontDescriptor: context.register(context.obj({ Type: 'FontDescriptor', FontName: 'Letters', Flags: 4, FontBBox: [0, -200, 500, 800], ItalicAngle: 0, Ascent: 800, Descent: -200, CapHeight: 700, StemV: 80 })) }));
    const font = context.register(context.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'Letters', Encoding: 'Identity-H', DescendantFonts: [inner], ToUnicode: context.register(context.flateStream(CMAP)) }));
    for (const { page: number, lines } of pages) {
        const page = document.getPage(number - 1), point = toPage(number), name = page.node.newFontDictionary('Letters', font), drawn = ['q BT 3 Tr'];
        for (const { text, box: [x0, y0, x1, y1] } of lines) {
            const [ax, ay] = point(x0, y1), [bx, by] = point(x1, y1), [cx, cy] = point(x0, y0), long = Math.hypot(bx - ax, by - ay), size = 0.8 * Math.hypot(cx - ax, cy - ay);
            if (!text || !(long > 0) || !(size > 0)) continue;
            const cos = (bx - ax) / long, sin = (by - ay) / long, lift = 0.25 * size;
            drawn.push(`${name} ${size.toFixed(2)} Tf ${(200 * long / (text.length * size)).toFixed(2)} Tz ${cos.toFixed(5)} ${sin.toFixed(5)} ${(-sin).toFixed(5)} ${cos.toFixed(5)} ${(ax - sin * lift).toFixed(2)} ${(ay + cos * lift).toFixed(2)} Tm <${codes(text)}> Tj`);
        }
        page.node.wrapContentStreams(context.register(context.flateStream('q')), context.register(context.flateStream(`Q\n${drawn.join('\n')}\nET Q`)));
    }
    const names = document.catalog.get(PDFName.of('Names')), files = names && context.lookup(names)?.get?.(PDFName.of('EmbeddedFiles')), list = files && context.lookup(files)?.get?.(PDFName.of('Names'));
    if (list) { const own = context.lookup(list, PDFArray); for (let i = own.size() - 2; i >= 0; i -= 2) if (own.get(i).decodeText?.() === NAME) { own.remove(i + 1); own.remove(i); } }
    await document.attach(new TextEncoder().encode(JSON.stringify(pages)), NAME, { mimeType: 'application/json' });
    return document.save();
}
