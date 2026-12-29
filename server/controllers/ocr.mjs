// Making the text of scanned PDFs and downloading original / OCR-enriched PDFs.
import path from 'node:path';
import { Refusal, body } from '../http.mjs';
import { PAGES } from '../services/ocr.mjs';

export function createOcrController({ auth }) {
    /** The home computer is its owner's: only who runs the site may give it a book. */
    const homeFor = req => auth.enabled && !auth.isAdmin(req.user) ? null : req.library.ocr.home();
    return {
        getStatus: req => {
            const { id } = req.params;
            const book = req.library.find(id);
            return { json: { installed: req.library.ocr.installed(), home: homeFor(req), text: Boolean(book.text_file), own: Boolean(book.own_text), job: req.library.ocr.status(req.library.reader, id) } };
        },
        start: async req => {
            const { id } = req.params;
            const book = req.library.find(id), { pages = null, place = 'here' } = await body(req), { ocr, reader } = req.library;
            if (book.format !== 'pdf' || pages !== null && !PAGES.test(pages) || !(place === 'here' ? ocr.installed() : place === 'home' && homeFor(req))) throw new Refusal(400, 'server.badOcrRequest');
            // Pages read before keep their text: the new ones are added to it.
            const started = ocr.start({ reader, book: id, input: pages && book.text_file || book.file, output: `${id}-text-${Date.now()}.pdf`, pages, place });
            if (!started) throw new Refusal(409, 'server.ocrAlreadyRunning');
            return { status: 202, json: {} };
        },
        chooseText: async req => {
            const book = req.library.find(req.params.id), { own } = await body(req);
            if (!book.text_file) throw new Refusal(404, 'server.noTextPdf');
            if (typeof own !== 'boolean') throw new Refusal(400, 'server.badOcrRequest');
            await req.library.chooseText(book, own);
            return { json: {} };
        },
        // Stops what runs; when nothing does, takes the text away.
        cancelOrRemove: async req => {
            const { id } = req.params;
            const book = req.library.find(id);
            const { ocr, reader } = req.library;
            if (['waiting', 'working'].includes(ocr.status(reader, id)?.state)) ocr.cancel(reader, id);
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
