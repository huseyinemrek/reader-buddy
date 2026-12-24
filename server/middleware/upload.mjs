// Streaming Multer storage for multipart book/cover uploads; non-multipart requests pass through as raw streams.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { Refusal } from '../http.mjs';

export const BOOK_EXT = /\.(pdf|epub|html|htm|htmlz|zip)$/iu;
export const LARGEST_BOOK = 500e6;
export const LARGEST_COVER = 15e6;

const safeUnlink = file => file ? fs.promises.rm(file, { force: true }) : Promise.resolve();

export async function removeTempUploads(req) {
    const groups = req.files && typeof req.files === 'object' ? Object.values(req.files) : [];
    const jobs = [];
    for (const list of groups) for (const file of list) jobs.push(safeUnlink(file?.path));
    await Promise.all(jobs);
}

function createQuotaDiskStorage() {
    return {
        _handleFile(req, file, callback) {
            const isBook = file.fieldname === 'book';
            const ext = isBook ? BOOK_EXT.exec(file.originalname || '')?.[1]?.toLowerCase() : null;
            if (isBook && !ext) {
                file.stream.resume();
                callback(new Refusal(415, 'server.badFormat'));
                return;
            }
            const limit = isBook ? LARGEST_BOOK : LARGEST_COVER;
            const folder = path.join(req.library.folder, isBook ? 'books' : 'covers');
            const target = path.join(folder, `.upload-${crypto.randomUUID()}${ext ? `.${ext}` : ''}`);
            const output = fs.createWriteStream(target);
            let size = 0, failed = false;

            const fail = error => {
                if (failed) return;
                failed = true;
                file.stream.unpipe(output);
                file.stream.resume();
                output.destroy();
                safeUnlink(target).finally(() => callback(error));
            };

            file.stream.on('data', chunk => {
                if (failed) return;
                size += chunk.length;
                if (size > limit) {
                    fail(isBook
                        ? new Refusal(413, 'server.bookTooBig', { size: 500 })
                        : new Refusal(413, 'server.coverTooBig', { size: 15 }));
                    return;
                }
                try { req.uploadTracking?.add(chunk.length); }
                catch (error) { fail(error); }
            });
            file.stream.on('error', fail);
            output.on('error', fail);
            output.on('finish', () => { if (!failed) callback(null, { path: target, size, destination: folder, filename: path.basename(target) }); });
            file.stream.pipe(output);
        },
        _removeFile(req, file, callback) {
            safeUnlink(file?.path).then(() => callback(null), callback);
        }
    };
}

/** Parses `multipart/form-data` book uploads (`book`, optional `cover`) straight to disk; skips raw body uploads. */
export function createBookUpload(quota) {
    const parser = multer({
        storage: createQuotaDiskStorage(),
        limits: { fileSize: LARGEST_BOOK, files: 2, fields: 8, fieldSize: 2 * 1024 * 1024 }
    }).fields([{ name: 'book', maxCount: 1 }, { name: 'cover', maxCount: 1 }]);

    return async (req, res, next) => {
        if (!req.is('multipart/form-data')) { next(); return; }
        try {
            if (quota) req.uploadTracking = await quota.begin(req.library.folder);
        } catch (error) { next(error); return; }

        parser(req, res, error => {
            if (!error) { next(); return; }
            req.uploadTracking?.finish();
            removeTempUploads(req).finally(() => {
                if (error instanceof Refusal) next(error);
                else if (error.code === 'LIMIT_FILE_SIZE') next(new Refusal(413, 'server.bookTooBig', { size: 500 }));
                else if (error instanceof multer.MulterError) next(new Refusal(400, 'server.badUpload'));
                else next(error);
            });
        });
    };
}
