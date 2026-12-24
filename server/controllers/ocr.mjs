// Making the text of scanned PDFs and downloading original / OCR-enriched PDFs.
import path from 'node:path';
import { Refusal, body } from '../http.mjs';
import { PAGES } from '../services/ocr.mjs';

export function createOcrController() {
    return {
        getStatus: req => {
            const { id } = req.params;
            const book = req.library.find(id);
            return { json: { installed: req.library.ocr.installed(), text: Boolean(book.text_file), job: req.library.ocr.status(req.library.ocrKey(id)) } };
        },
        start: async req => {
            const { id } = req.params;
            const book = req.library.find(id), { pages = null } = await body(req);
            if (book.format !== 'pdf' || pages !== null && !PAGES.test(pages)) throw new Refusal(400, 'server.badOcrRequest');
            // Pages read before keep their text: the new ones are added to it.
            const output = path.join(req.library.folder, 'books', `${id}-text-${Date.now()}.pdf`);
            const started = req.library.ocr.start({
                key: req.library.ocrKey(id),
                input: req.library.fileOf(book, { text: Boolean(pages) }),
                output,
                done: () => req.library.changeText(id, path.basename(output)),
                pages
            });
            if (!started) throw new Refusal(409, 'server.ocrAlreadyRunning');
            return { status: 202, json: {} };
        },
        // Stops what runs; when nothing does, takes the text away.
        cancelOrRemove: async req => {
            const { id } = req.params;
            const book = req.library.find(id);
            if (['waiting', 'working'].includes(req.library.ocr.status(req.library.ocrKey(id))?.state)) req.library.ocr.cancel(req.library.ocrKey(id));
            else if (book.text_file) await req.library.changeText(id, null);
            return { json: {} };
        },
        getSourcePdf: req => {
            const book = req.library.find(req.params.id);
            if (book.format !== 'pdf') throw new Refusal(404, 'server.noTextPdf');
            return { file: req.library.fileOf(book), ...(Object.hasOwn(req.query, 'open') ? {} : { download: `${book.title}.pdf` }) };
        },
        getTextPdf: req => {
            const book = req.library.find(req.params.id);
            if (!book.text_file) throw new Refusal(404, 'server.noTextPdf');
            return { file: path.join(req.library.folder, 'books', book.text_file), download: `${book.title} (metinli).pdf` };
        }
    };
}
