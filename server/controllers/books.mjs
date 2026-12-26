// Books, shelves, library order, and cover uploads (both multipart/form-data via Multer and raw body).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { classifyKind } from '../../reader-core/kinds.js';
import { readEpub } from '../services/epub.mjs';
import { readHtmlBook } from '../services/html-book.mjs';
import { NO_COVER } from '../models/library.mjs';
import { Refusal, body, bytesOf, partsOf, written } from '../http.mjs';
import { BOOK_EXT, LARGEST_BOOK, LARGEST_COVER, removeTempUploads } from '../middleware/upload.mjs';

const KINDS = ['book', 'notes', 'article', 'other', null];
const SORTS = ['recent', 'added', 'title', 'own'];
const THEME_SLOTS = 5;
const HEX_COLOR = /^#[0-9a-f]{6}$/iu;
const IMAGES = { '89504e47': 'png', 'ffd8ff': 'jpg', '52494646': 'webp', '47494638': 'gif' };   // by the first bytes of the file

function sanitizeThemeColor(slot) {
    if (slot === null) return null;
    if (!slot || typeof slot !== 'object' || Array.isArray(slot)) return undefined;
    const { side, page, ink, name } = slot;
    if (![side, page, ink].every(c => typeof c === 'string' && HEX_COLOR.test(c))) return undefined;
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 30) : '';
    return { side: side.toLowerCase(), page: page.toLowerCase(), ink: ink.toLowerCase(), ...(cleanName ? { name: cleanName } : {}) };
}

function sanitizeThemeSlots(raw, { allowLegacy4 = false } = {}) {
    if (!Array.isArray(raw)) return null;
    if (raw.length !== THEME_SLOTS && !(allowLegacy4 && raw.length === 4)) return null;
    const out = [];
    for (const slot of raw) {
        const clean = sanitizeThemeColor(slot);
        if (clean === undefined) return null;
        out.push(clean);
    }
    while (out.length < THEME_SLOTS) out.push(null);
    return out;
}

function readStoredThemes(raw) {
    const empty = { slots: Array(THEME_SLOTS).fill(null), previousCustom: null };
    if (Array.isArray(raw)) {
        const slots = sanitizeThemeSlots(raw, { allowLegacy4: true });
        return slots ? { slots, previousCustom: null } : empty;
    }
    if (!raw || typeof raw !== 'object') return empty;
    const slots = sanitizeThemeSlots(raw.slots, { allowLegacy4: true });
    const previousCustom = sanitizeThemeColor(raw.previousCustom ?? null);
    return { slots: slots || empty.slots, previousCustom: previousCustom === undefined ? null : previousCustom };
}

const imageTypeOf = buffer => {
    const start = buffer.toString('hex', 0, 4);
    return Object.entries(IMAGES).find(([sign]) => start.startsWith(sign))?.[1] || null;
};

async function finalizeBook({ library, id, name, ext, format, target, coverFile }) {
    const { store, folder } = library;
    const head = Buffer.alloc(1024);
    const handle = await fs.promises.open(target);
    try { await handle.read(head, 0, 1024, 0); }
    finally { await handle.close(); }

    const isZip = ext === 'epub' || ext === 'htmlz' || ext === 'zip';
    if (ext === 'pdf' ? !head.includes('%PDF-') : isZip && head.toString('latin1', 0, 2) !== 'PK') {
        throw new Refusal(422, 'server.corruptFile');
    }

    let title = '';
    if (ext !== 'pdf') {
        try {
            const bytes = await fs.promises.readFile(target);
            title = (ext === 'epub' ? readEpub(bytes) : readHtmlBook(bytes, name)).title;
        } catch (error) {
            throw new Refusal(422, error.message);
        }
    }

    let coverName = null;
    if (coverFile) {
        const probe = Buffer.alloc(8);
        const coverHandle = await fs.promises.open(coverFile.path);
        try { await coverHandle.read(probe, 0, 8, 0); }
        finally { await coverHandle.close(); }
        const coverType = imageTypeOf(probe);
        if (!coverType) throw new Refusal(415, 'server.badCoverFormat');
        coverName = `${id}-${Date.now()}.${coverType}`;
        await fs.promises.rename(coverFile.path, path.join(folder, 'covers', coverName));
    }

    const book = store.addBook({
        id,
        title: title || name.replace(/\.\w+$/u, '').replace(/[_-]+/gu, ' ').trim(),
        kind: classifyKind({ fileName: name, title, format: ext }),
        source_name: name,
        format,
        file: path.basename(target)
    });
    if (coverName) await library.changeCover(book, coverName);
    else await library.addCover(book).catch(() => { /* A book without a cover is still a book. */ });
    return { status: 201, json: library.show(store.book(id)) };
}

export function createBooksController(quota = null) {
    return {
        getLibrary: req => {
            const { store, show } = req.library;
            return { json: { books: store.books().map(show), shelves: store.shelves(), sort: store.setting('sort', 'recent') } };
        },
        updateLibrary: async req => {
            const { store } = req.library;
            const { sort, order } = await body(req);
            if (!SORTS.includes(sort) || order !== undefined && !(Array.isArray(order) && order.every(id => typeof id === 'string'))) {
                throw new Refusal(400, 'server.badOrder');
            }
            store.keepSetting('sort', sort);
            if (order) store.setOrder(order);
            return { json: {} };
        },
        getThemes: req => {
            const raw = req.library.store.setting('themes', null);
            return { json: readStoredThemes(raw) };
        },
        putThemes: async req => {
            const payload = await body(req);
            const cleanSlots = sanitizeThemeSlots(payload?.slots);
            const cleanPrev = payload && 'previousCustom' in payload ? sanitizeThemeColor(payload.previousCustom) : null;
            if (!cleanSlots || cleanPrev === undefined) throw new Refusal(400, 'server.badThemes');
            const stored = { slots: cleanSlots, previousCustom: cleanPrev };
            req.library.store.keepSetting('themes', stored);
            return { json: stored };
        },
        createShelf: async req => {
            const name = written((await body(req)).name, 80, 'library.shelfName');
            if (!name) throw new Refusal(400, 'server.shelfName');
            req.library.store.addShelf(name);
            return { status: 201, json: req.library.store.shelves() };
        },
        deleteShelf: req => {
            if (!req.library.store.removeShelf(req.params.name)) throw new Refusal(404, 'server.noShelf');
            return { json: {} };
        },
        updateSeries: async req => {
            const { store, show } = req.library;
            const { ids, series } = await body(req);
            if (!Array.isArray(ids) || !ids.length || !ids.every(id => typeof id === 'string' && id)) {
                throw new Refusal(400, 'server.badSeries');
            }
            const clean = series === null ? null : series === '' ? '' : written(series, 120, 'library.seriesLabel');
            if (series !== null && series !== '' && !clean) throw new Refusal(400, 'server.badSeries');
            const unique = [...new Set(ids)];
            for (const id of unique) req.library.find(id);
            store.setSeries(unique, clean);
            return { json: { books: unique.map(id => show(store.book(id))) } };
        },
        listBooks: req => ({ json: req.library.store.books().map(req.library.show) }),
        getBook: req => ({ json: req.library.show(req.library.find(req.params.id)) }),
        updateBook: async req => {
            const { id } = req.params;
            const { store } = req.library;
            const book = req.library.find(id), wanted = await body(req), next = { ...book };
            if ('title' in wanted) next.title = written(wanted.title, 300, 'library.bookNameLabel') || book.title;
            if ('kind' in wanted) { if (!KINDS.includes(wanted.kind)) throw new Refusal(400, 'server.badType'); next.kind = wanted.kind; }
            if ('shelf' in wanted) { next.shelf = wanted.shelf || null; if (next.shelf && !store.shelves().includes(next.shelf)) throw new Refusal(400, 'server.noShelf'); }
            if ('series' in wanted) {
                next.series = wanted.series === null ? null : wanted.series === '' ? '' : written(wanted.series, 120, 'library.seriesLabel');
            }
            if ('to_read' in wanted) next.to_read = wanted.to_read ? 1 : 0;
            store.editBook(next);
            return { json: req.library.show(store.book(id)) };
        },
        deleteBook: async req => {
            const { id } = req.params;
            const { store, folder, ocr } = req.library;
            const book = req.library.find(id);
            ocr.forget(req.library.reader, id);
            store.removeBook(id);
            req.library.epubs.delete(id);
            await req.library.calls?.forgetBook(id);
            for (const file of [book.file, book.text_file]) if (file) await fs.promises.rm(path.join(folder, 'books', file), { force: true });
            if (book.cover && book.cover !== NO_COVER) await fs.promises.rm(path.join(folder, 'covers', book.cover), { force: true });
            for (const name of await fs.promises.readdir(path.join(folder, 'read'))) {
                if (name.startsWith(`${id}-`)) await fs.promises.rm(path.join(folder, 'read', name), { recursive: true, force: true });
            }
            return { json: {} };
        },
        createBook: async req => {
            const library = req.library;
            const { store, folder } = library;
            const id = `book_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
            const multipart = Boolean(req.files && typeof req.files === 'object');
            const bookFile = multipart ? req.files.book?.[0] : null;
            const coverFile = multipart ? req.files.cover?.[0] : null;

            const name = multipart ? String(bookFile?.originalname || req.query.name || '') : String(req.query.name || '');
            const ext = BOOK_EXT.exec(name)?.[1]?.toLowerCase();
            if (multipart && !bookFile) {
                req.uploadTracking?.finish();
                await removeTempUploads(req);
                throw new Refusal(400, 'server.badUpload');
            }
            if (!ext) {
                req.uploadTracking?.finish();
                await removeTempUploads(req);
                throw new Refusal(415, 'server.badFormat');
            }

            const format = ext === 'pdf' ? 'pdf' : 'epub';
            const target = path.join(folder, 'books', `${id}.${ext}`);
            const tracking = multipart ? req.uploadTracking : (quota ? await quota.begin(folder) : null);

            try {
                if (multipart) {
                    await fs.promises.rename(bookFile.path, target);
                } else {
                    let size = 0;
                    const bounded = async function* () {
                        for await (const part of partsOf(req)) {
                            size += part.length;
                            if (size > LARGEST_BOOK) throw new Refusal(413, 'server.bookTooBig', { size: 500 });
                            tracking?.add(part.length);
                            yield part;
                        }
                    };
                    await pipeline(bounded, fs.createWriteStream(target));
                }
                return await finalizeBook({ library, id, name, ext, format, target, coverFile });
            } catch (error) {
                if (!store.book(id)) await fs.promises.rm(target, { force: true });
                if (multipart) await removeTempUploads(req);
                throw error;
            } finally {
                tracking?.finish();
            }
        },
        getCover: async req => {
            const { id } = req.params;
            const book = req.library.find(id);
            if (!book.cover) await req.library.addCover(book);
            const { cover } = req.library.store.book(id);
            if (!cover || cover === NO_COVER) throw new Refusal(404, 'server.noCover');
            return { file: path.join(req.library.folder, 'covers', cover), keep: true };
        },
        putCover: async req => {
            const { id } = req.params;
            const { store, folder } = req.library;
            const book = req.library.find(id);
            const bytes = await bytesOf(req, LARGEST_COVER, 'server.coverTooBig', { size: 15 });
            const type = imageTypeOf(bytes);
            if (!type) throw new Refusal(415, 'server.badCoverFormat');
            if (quota) await quota.check(folder, bytes.length);
            const name = `${id}-${Date.now()}.${type}`;
            await fs.promises.writeFile(path.join(folder, 'covers', name), bytes);
            await req.library.changeCover(book, name);
            return { json: req.library.show(store.book(id)) };
        },
        deleteCover: async req => {
            const { id } = req.params;
            await req.library.changeCover(req.library.find(id), NO_COVER);
            return { json: req.library.show(req.library.store.book(id)) };
        }
    };
}
