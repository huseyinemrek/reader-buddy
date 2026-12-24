// Administrator API controller: accounts, storage, books, access control, OCR queue, and Firebase users.
import fs from 'node:fs';
import path from 'node:path';
import { LOCAL_READER, validUid } from '../models/accounts.mjs';
import { openStore } from '../models/store.mjs';
import { accountBytes, bookUsage } from '../models/quota.mjs';
import { Refusal, body, languageOf } from '../http.mjs';

const EMPTY_USAGE = Object.freeze({ file: 0, cover: 0, cache: 0, total: 0 });

const addUsage = (left, right) => ({
    file: left.file + (right?.file || 0),
    cover: left.cover + (right?.cover || 0),
    cache: left.cache + (right?.cache || 0),
    total: left.total + (right?.total || 0)
});

async function mapWindow(items, limit, work) {
    const results = new Array(items.length);
    let index = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (index < items.length) {
            const current = index++;
            results[current] = await work(items[current], current);
        }
    });
    await Promise.all(workers);
    return results;
}

export function createAdminController({ folder, auth, adminUsers, libraryFolderOf, libraries, ocr, maxAccountBytes }) {
    const { accounts } = auth;

    /** Reads an account's store without keeping idle SQLite connections open. */
    function withStore(uid, work) {
        const open = libraries.get(uid);
        if (open) return work(open.store, open.folder);
        const target = libraryFolderOf(uid);
        if (!fs.existsSync(path.join(target, 'ink.db'))) return null;
        const store = openStore(target);
        try { return work(store, target); }
        finally { store.db.close(); }
    }

    async function booksOf(uid) {
        const target = libraryFolderOf(uid);
        const rows = withStore(uid, store => store.books().map(book => {
            const position = store.position(book.id);
            return { ...book, device: position?.device || null };
        })) || [];
        return mapWindow(rows, 8, async book => ({
            id: book.id, title: book.title, format: book.format, added: book.added || null,
            progress: Number(book.progress) || 0, read: book.read || null, device: book.device,
            usage: await bookUsage(target, book)
        }));
    }

    async function deleteOneBook(uid, bookId) {
        const target = libraryFolderOf(uid);
        const book = withStore(uid, store => store.book(bookId) || null);
        if (!book) return null;
        const usage = await bookUsage(target, book);
        const open = libraries.get(uid);
        if (open) {
            ocr.cancel(open.ocrKey(bookId));
            open.store.removeBook(bookId);
            open.epubs.delete(bookId);
            await open.calls?.forgetBook(bookId);
        } else {
            ocr.cancel(`${target} ${bookId}`);
            withStore(uid, store => store.removeBook(bookId));
        }
        for (const file of [book.file, book.text_file]) {
            if (file) await fs.promises.rm(path.join(target, 'books', file), { force: true });
        }
        if (book.cover && book.cover !== '-') await fs.promises.rm(path.join(target, 'covers', book.cover), { force: true });
        try {
            for (const name of await fs.promises.readdir(path.join(target, 'read'))) {
                if (name.startsWith(`${bookId}-`)) await fs.promises.rm(path.join(target, 'read', name), { recursive: true, force: true });
            }
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        return usage.total;
    }

    function queueSummary() {
        const counts = { pending: 0, processing: 0, completed: 0, failed: 0, installed: ocr.installed() };
        for (const library of libraries.values()) {
            for (const { id } of library.store.books()) {
                const state = ocr.status(library.ocrKey(id))?.state;
                if (state === 'waiting') counts.pending += 1;
                else if (state === 'working') counts.processing += 1;
                else if (state === 'done') counts.completed += 1;
                else if (state === 'failed') counts.failed += 1;
            }
        }
        return counts;
    }

    async function clearAccountFiles(uid) {
        const target = libraryFolderOf(uid);
        if (uid !== LOCAL_READER) {
            await fs.promises.rm(target, { recursive: true, force: true });
            return;
        }
        // Local reader shares the root folder with accounts/ and accounts.db; remove only local library data.
        let entries = [];
        try { entries = await fs.promises.readdir(target); } catch { return; }
        for (const name of entries) {
            if (['books', 'covers', 'read'].includes(name) || name.startsWith('texts-') || name.startsWith('ink.db')) {
                await fs.promises.rm(path.join(target, name), { recursive: true, force: true });
            }
        }
    }

    return {
        me: req => ({
            noStore: true,
            json: { admin: auth.isAdmin(req.user), uid: req.user.uid, email: req.user.email || null, authEnabled: auth.enabled }
        }),
        summary: async req => {
            const list = accounts.list();
            let totalBooks = 0, totalUsage = EMPTY_USAGE;
            const rows = await mapWindow(list, 8, async account => {
                const books = await booksOf(account.uid);
                let usage = EMPTY_USAGE;
                for (const book of books) usage = addUsage(usage, book.usage);
                return { ...account, admin: auth.isAdmin(account), books: books.length, usage };
            });
            for (const row of rows) {
                totalBooks += row.books;
                totalUsage = addUsage(totalUsage, row.usage);
            }
            rows.sort((left, right) => right.usage.total - left.usage.total || String(left.email || left.uid).localeCompare(String(right.email || right.uid)));
            let disk = null;
            try {
                const stats = await fs.promises.statfs(folder);
                disk = { total: stats.blocks * stats.bsize, free: stats.bavail * stats.bsize };
            } catch { /* Not every file system reports its size. */ }
            return {
                noStore: true,
                json: {
                    generatedAt: Date.now(), you: req.user.uid, disk, maxAccountBytes,
                    firebase: adminUsers.configured, usage: totalUsage, books: totalBooks,
                    accounts: rows, queue: queueSummary()
                }
            };
        },
        accountBooks: async req => {
            const id = validUid(req.params.uid);
            const books = (await booksOf(id)).sort((left, right) => right.usage.total - left.usage.total);
            return { noStore: true, json: { uid: id, books } };
        },
        setAccess: async req => {
            const id = validUid(req.params.uid), { blocked } = await body(req);
            if (typeof blocked !== 'boolean') throw new Refusal(400, 'server.blockedFlag');
            if (id === req.user.uid && blocked) throw new Refusal(400, 'server.ownAdminClose');
            return { json: accounts.setBlocked(id, blocked) };
        },
        deleteAccount: async req => {
            const id = validUid(req.params.uid);
            if (id === req.user.uid) throw new Refusal(400, 'server.ownAdminDelete');
            const keepAccess = req.query.keepAccess === '1';
            if (!keepAccess) accounts.setBlocked(id, true);
            const target = libraryFolderOf(id);
            const deletedBooks = withStore(id, store => store.books().length) || 0;
            const freedBytes = await accountBytes(target);
            const open = libraries.get(id);
            if (open) { open.close(); libraries.delete(id); }
            await clearAccountFiles(id);
            accounts.markDeleted(id, { block: !keepAccess });
            const firebase = adminUsers.configured && !keepAccess
                ? await adminUsers.deleteUser(id).then(() => ({ deleted: true }), error => ({ deleted: false, error: error instanceof Refusal ? error.tell(languageOf(req)) : error.message }))
                : null;
            return { json: { ok: true, deletedBooks, freedBytes, blocked: !keepAccess, firebase } };
        },
        deleteAccountBook: async req => {
            const freedBytes = await deleteOneBook(validUid(req.params.uid), req.params.id);
            if (freedBytes === null) throw new Refusal(404, 'server.noBook');
            return { json: { ok: true, freedBytes } };
        },
        deleteBook: async req => {
            const explicitUid = req.query.uid ? String(req.query.uid) : '';
            if (explicitUid) {
                const freedBytes = await deleteOneBook(validUid(explicitUid), req.params.id);
                if (freedBytes === null) throw new Refusal(404, 'server.noBook');
                return { json: { ok: true, freedBytes } };
            }
            for (const account of accounts.list()) {
                const freedBytes = await deleteOneBook(account.uid, req.params.id);
                if (freedBytes !== null) return { json: { ok: true, freedBytes } };
            }
            throw new Refusal(404, 'server.noBook');
        },
        listFirebaseUsers: async req => {
            const search = String(req.query.search || '').trim();
            if (search.length > 320) throw new Refusal(400, 'server.searchTooLong');
            const pageToken = req.query.pageToken ? String(req.query.pageToken) : undefined;
            return { noStore: true, json: await (search ? adminUsers.findUser(search) : adminUsers.listUsers(pageToken)) };
        },
        setFirebaseDisabled: async req => {
            const id = validUid(req.params.uid), { disabled } = await body(req);
            if (typeof disabled !== 'boolean') throw new Refusal(400, 'server.disabledFlag');
            if (id === req.user.uid && disabled) throw new Refusal(400, 'server.ownAdminDisable');
            return { json: await adminUsers.setDisabled(id, disabled) };
        },
        revokeFirebaseSessions: async req => {
            await adminUsers.revokeSessions(validUid(req.params.uid));
            return { json: { ok: true } };
        }
    };
}
