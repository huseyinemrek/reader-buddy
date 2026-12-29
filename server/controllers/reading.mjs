// Reading content, EPUB export, pages, figures, embedded book files, and reading positions.
import fs from 'node:fs';
import path from 'node:path';
import { Refusal, TYPES, body, typeOf } from '../http.mjs';

const LARGEST_PART = 36e6;   // dots

export function createReadingController() {
    return {
        deletePosition: req => {
            req.library.find(req.params.id);
            req.library.store.forgetPosition(req.params.id);
            return { json: {} };
        },
        getEpub: async req => {
            const { id } = req.params;
            const book = req.library.find(id);
            if (book.format === 'epub') return { file: req.library.fileOf(book), download: `${book.title}${path.extname(book.file).toLowerCase() || '.epub'}` };
            const read = await req.library.pdfOf(book), target = path.join(read, 'book.epub');
            if (!fs.existsSync(target)) await req.library.converter.epub({ file: req.library.fileOf(book, { text: true }), folder: read, target, id, title: book.title });
            return { file: target, download: `${book.title}.epub` };
        },
        getContent: async req => {
            const book = req.library.find(req.params.id);
            if (book.format === 'pdf') return { file: path.join(await req.library.pdfOf(book), 'content.json'), revalidate: true };
            return { json: await req.library.contentOf(book), revalidate: true };
        },
        getPicture: async req => {
            const { id, picture } = req.params, book = req.library.find(id);
            const font = /^f[0-9a-f]+\.otf$/u.test(picture), place = /^(\d+)-(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)(?:,(-?\d+))?$/u.exec(picture)?.slice(1).map(Number);
            if (book.format !== 'pdf' || !(font || place?.[0])) throw new Refusal(404, 'server.noPictureFound');
            if (font) {
                const file = path.join(await req.library.pdfOf(book), picture);
                if (!fs.existsSync(file)) throw new Refusal(404, 'server.noFile');
                return { file, keep: true };
            }
            const [number, x0, y0, x1, y1, lying] = place, bytes = await req.library.converter.picture({ file: req.library.fileOf(book, { text: true }), number, box: { x0, y0, x1, y1 }, lying: lying || 0 });
            if (!bytes) throw new Refusal(404, 'server.noPictureFound');
            return { bytes: Buffer.from(bytes), type: 'image/jpeg', keep: true };
        },
        getFile: async req => {
            const rest = req.params[0];
            const bytes = (await req.library.epubOf(req.library.find(req.params.id))).read(rest);
            if (!bytes) throw new Refusal(404, 'server.noFile');
            // (A page of the book never opens as a page of this site.)
            return { bytes, type: /\.x?html?$/iu.test(rest) ? 'text/plain; charset=utf-8' : typeOf(rest), keep: true };
        },
        getPage: async req => {
            const { id, number } = req.params;
            const book = req.library.find(id), n = Number(number), asked = Number(req.query.width), corner = /^(\d+),(\d+),(\d+),(\d+)$/u.exec(String(req.query.part || ''));
            const part = corner && { x: Number(corner[1]), y: Number(corner[2]), width: Number(corner[3]), height: Number(corner[4]) };
            const width = part ? asked : Math.min(1800, Math.max(200, Math.round(asked / 200) * 200 || 1000));
            if (part && !(asked > 0 && asked <= 20000 && part.width > 0 && part.height > 0 && part.width * part.height <= LARGEST_PART)) throw new Refusal(400, 'server.badPagePart');
            if (book.format !== 'pdf' || !Number.isInteger(n) || n < 1) throw new Refusal(404, 'server.badPage');
            return { bytes: await req.library.converter.page({ file: req.library.fileOf(book), number: n, width, part }), type: TYPES.jpg, keep: true };
        },
        getWords: async req => {
            const { id, number } = req.params;
            const book = req.library.find(id), n = Number(number);
            if (book.format !== 'pdf' || !Number.isInteger(n) || n < 1) throw new Refusal(404, 'server.badPage');
            return { json: await req.library.converter.words({ file: req.library.fileOf(book, { text: true }), before: book.text_file && req.library.fileOf(book), own: Boolean(book.own_text), number: n }), revalidate: true };
        },
        getPosition: req => {
            req.library.find(req.params.id);
            return { json: req.library.store.position(req.params.id) || { place: null, progress: 0, revision: 0 } };
        },
        putPosition: async req => {
            const { id } = req.params;
            req.library.find(id);
            const { place, progress, revision, device } = await body(req);
            if (!place || typeof place !== 'object' || !(progress >= 0 && progress <= 100) || !Number.isInteger(revision)) throw new Refusal(400, 'server.badPosition');
            const saved = req.library.store.savePosition({ book: id, place, progress, revision, device: device && { id: String(device.id).slice(0, 40), name: String(device.name).slice(0, 80) } });
            if (!saved) throw new Refusal(409, 'server.newerElsewhere', {}, { code: 'position-conflict', details: { position: req.library.store.position(id) } });
            return { json: { revision: saved } };
        }
    };
}
