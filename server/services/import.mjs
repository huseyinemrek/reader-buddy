// Brings books, places, shelves and notes over from the old library. The old library is only read.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { libraryFolder, openAccounts } from '../models/accounts.mjs';
import { openStore } from '../models/store.mjs';
import { importMap } from './import/map.mjs';
import { importWikis } from './import/wikis.mjs';

const PROVIDERS = { gemini: 'google-ai-ultra', gpt: 'openai-codex', claude: 'anthropic', grok: 'xai' };
/** The old chats, with their sources: { sourceId, bookId, sectionIndex, page, quote } there. */
function importChats(old, store) {
    const messages = old.prepare('SELECT * FROM reader_chat_messages WHERE chat_id = ? ORDER BY seq'), known = id => store.book(id) ? id : null;
    const chats = old.prepare('SELECT * FROM reader_chats').all();
    for (const chat of chats) {
        const [, model, level] = /^(.*?)(?:-(low|medium|high|xhigh|max))?$/u.exec(chat.model || '');
        store.keepChat({ id: chat.id, title: chat.title, book: known(chat.book_id), updated: chat.updated_at, options: { provider: PROVIDERS[chat.provider] || chat.provider, model, level, scope: chat.scope_mode === 'selected' ? 'chosen' : chat.scope_mode, books: JSON.parse(chat.scope_books || '[]'), spoilers: chat.spoiler_mode === 'full' } });
        for (const said of messages.all(chat.id)) store.addMessage({
            id: `${chat.id}-${said.seq}`, chat: chat.id, role: said.role, text: said.content, model: said.model && `${PROVIDERS[said.provider] || said.provider}/${said.model}`, created: said.created_at,
            sources: JSON.parse(said.sources || '[]').filter(source => known(source.bookId)).map(source => ({ id: source.sourceId, book: source.bookId, title: source.title, where: source.page ? `Sayfa ${source.page}` : source.sectionTitle || `Bölüm ${source.sectionIndex + 1}`, section: source.page ? source.page - 1 : source.sectionIndex, quote: source.quote || '' }))
        });
    }
    return chats.length;
}

/** The old database as one reader has it: every table that says whose a row is shows only theirs. */
function openFor(file, reader) {
    const old = new DatabaseSync(file, { readOnly: true });
    if (reader) for (const { name } of old.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table'").all()) {
        const owner = old.prepare(`PRAGMA main.table_info("${name}")`).all().find(column => ['uid', 'user_id'].includes(column.name))?.name;
        if (owner) old.exec(`CREATE TEMP VIEW "${name}" AS SELECT rowid AS rowid, * FROM main."${name}" WHERE ${owner} = '${reader.replaceAll("'", "''")}'`);
    }
    return old;
}

/** A server with sign-in: every account with its own library; who was shut out stays out. */
export function importAccounts(from, to) {
    fs.mkdirSync(to, { recursive: true });
    openAccounts(to).close();
    const old = new DatabaseSync(path.join(from, 'reader.db'), { readOnly: true }), db = new DatabaseSync(path.join(to, 'accounts.db')), time = value => value == null ? null : Number(new Date(value));
    const add = db.prepare('INSERT INTO accounts (uid, email, email_verified, created_at, last_seen_at, blocked, blocked_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const { uid, data } of old.prepare('SELECT uid, data FROM accounts').all()) {
        const { email, emailVerified, createdAt, lastSeenAt, blocked, blockedAt, deletedAt } = JSON.parse(data);
        add.run(uid, email || null, emailVerified ? 1 : 0, time(createdAt) || Date.now(), time(lastSeenAt) || 0, blocked ? 1 : 0, time(blockedAt), time(deletedAt));
    }
    const readers = old.prepare('SELECT DISTINCT user_id FROM books WHERE user_id IS NOT NULL').all().map(row => row.user_id);
    db.close(); old.close();
    return readers.map(reader => importLibrary(from, libraryFolder(to, reader), reader));
}

/** One library; `reader`, where the old database holds the libraries of several. */
export function importLibrary(from, to, reader = null) {
    for (const name of ['books', 'covers']) fs.mkdirSync(path.join(to, name), { recursive: true });
    const old = openFor(path.join(from, 'reader.db'), reader), store = openStore(to);
    // The same file under a second name takes no more room; on another disk it is copied.
    const copy = (file, folder) => { const target = path.join(to, folder, path.basename(file)); if (!fs.existsSync(target)) try { fs.linkSync(file, target); } catch { fs.copyFileSync(file, target); } return path.basename(file); };
    const upload = url => path.join(from, decodeURIComponent(url).replace(/^\//u, ''));
    const rows = old.prepare('SELECT id, edition_of, data FROM books').all().map(row => ({ ...row, data: JSON.parse(row.data) }));
    const shelves = new Map(old.prepare('SELECT book_id, name FROM library_shelf_members JOIN library_shelves ON library_shelves.id = shelf_id').all().map(row => [row.book_id, row.name]));
    const { librarySort, libraryOrder: order = [] } = JSON.parse(old.prepare('SELECT data FROM library_order').get()?.data || '{}'), skipped = [];
    const toRead = new Set(old.prepare('SELECT book_id FROM library_to_read').all().map(row => row.book_id));
    for (const { name } of old.prepare('SELECT name FROM library_shelves').all()) store.addShelf(name);
    store.keepSetting('sort', librarySort === 'custom' ? 'own' : librarySort || 'recent');
    let books = 0, notes = 0;
    for (const { id, data } of rows.filter(row => !row.edition_of)) {
        const format = /\.(pdf|epub)$/iu.exec(data.fileName)?.[1].toLowerCase();
        if (!format || !fs.existsSync(upload(data.bookUrl))) { skipped.push(data.title); continue; }
        if (store.book(id)) continue;
        // The PDF that OCR gave a text is this book's text, not another book.
        const edition = rows.findLast(row => row.edition_of === id && /\.pdf$/iu.test(row.data.fileName) && fs.existsSync(upload(row.data.bookUrl)));
        store.addBook({ id, title: data.title, kind: data.libraryType || null, format, file: copy(upload(data.bookUrl), 'books'), text_file: edition ? copy(upload(edition.data.bookUrl), 'books') : null,
            cover: data.coverUrl && fs.existsSync(upload(data.coverUrl)) ? copy(upload(data.coverUrl), 'covers') : null, shelf: shelves.get(id) || null, place: order.includes(id) ? order.indexOf(id) : null, added: data.addedAt,
            source_name: data.fileName.replace(`${id}_`, ''), to_read: toRead.has(id) ? 1 : 0 });
        const place = data.readerPosition?.locator;
        if (place) store.savePosition({ book: id, place: { section: place.section, char: place.char }, progress: Math.min(100, data.progress || 0), revision: 0, updated: data.positionUpdatedAt || data.addedAt, device: data.positionDevice && { id: data.positionDevice.id, name: data.positionDevice.label } });
        for (const note of old.prepare('SELECT id, created_at, data FROM reader_book_notes WHERE book_id = ? OR book_id IN (SELECT id FROM books WHERE edition_of = ?)').all(id, id)) {
            const { quote = '', text = '', position } = JSON.parse(note.data), at = position?.locator || { section: position?.chapterIndex ?? 0, char: position?.anchor?.char ?? 0 };
            store.db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?)').run(note.id, id, quote, text, JSON.stringify(at), note.created_at); notes += 1;
        }
        books += 1;
    }
    const chats = importChats(old, store), wiki = importWikis(old, store), map = importMap(old, store);
    store.db.close(); old.close();
    return { books, notes, chats, ...wiki, map, skipped };
}
