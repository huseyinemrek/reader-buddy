// The library on disk: one SQLite file and a folder of books.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { NOTES } from '../config/schema/map.mjs';
import { WIKI } from '../config/schema/wiki.mjs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS books (
  number INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, kind TEXT, source_name TEXT, to_read INTEGER NOT NULL DEFAULT 0, format TEXT NOT NULL CHECK (format IN ('pdf', 'epub')),
  file TEXT NOT NULL, text_file TEXT, own_text INTEGER NOT NULL DEFAULT 0, cover TEXT, shelf TEXT REFERENCES shelves(name) ON DELETE SET NULL, series TEXT, place INTEGER, added INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS shelves (name TEXT PRIMARY KEY COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS positions (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE, place TEXT NOT NULL, progress REAL NOT NULL, revision INTEGER NOT NULL, updated INTEGER NOT NULL, device TEXT);
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY, book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, quote TEXT NOT NULL, text TEXT NOT NULL, place TEXT, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS notes_of_book ON notes (book, created);
CREATE TABLE IF NOT EXISTS bookmarks (book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE, place TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT NOT NULL, book TEXT REFERENCES books(id) ON DELETE SET NULL, options TEXT NOT NULL DEFAULT '{}', updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('user', 'assistant')), text TEXT NOT NULL,
  sources TEXT NOT NULL DEFAULT '[]', model TEXT, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_of_chat ON messages (chat, created);
CREATE TABLE IF NOT EXISTS undo (id INTEGER PRIMARY KEY, turn TEXT NOT NULL, sql TEXT NOT NULL);`;

export function openStore(folder) {
    const db = new DatabaseSync(path.join(folder, 'ink.db'));
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; ${SCHEMA} ${WIKI} ${NOTES}`);
    if (!db.prepare("SELECT 1 FROM pragma_table_info('books') WHERE name = 'series'").get()) db.exec('ALTER TABLE books ADD COLUMN series TEXT');
    if (!db.prepare("SELECT 1 FROM pragma_table_info('books') WHERE name = 'own_text'").get()) db.exec('ALTER TABLE books ADD COLUMN own_text INTEGER NOT NULL DEFAULT 0');
    const listed = `SELECT books.*, positions.progress, positions.updated AS read FROM books LEFT JOIN positions ON positions.book = books.id`;
    const all = db.prepare(`${listed} ORDER BY books.place IS NULL DESC, books.place, books.added DESC`), one = db.prepare(`${listed} WHERE books.id = ?`);
    const add = db.prepare('INSERT INTO books (id, title, kind, source_name, to_read, format, file, text_file, cover, shelf, series, place, added) VALUES (:id, :title, :kind, :source_name, :to_read, :format, :file, :text_file, :cover, :shelf, :series, :place, :added)');
    const cover = db.prepare('UPDATE books SET cover = ? WHERE id = ?'), text = db.prepare('UPDATE books SET text_file = ?, own_text = ? WHERE id = ?');
    const position = db.prepare('SELECT * FROM positions WHERE book = ?');
    // A tab left open on another device knows an older revision: its place never replaces a newer one.
    const save = db.prepare(`INSERT INTO positions (book, place, progress, revision, updated, device) VALUES (:book, :place, :progress, 1, :updated, :device)
        ON CONFLICT (book) DO UPDATE SET place = :place, progress = :progress, revision = revision + 1, updated = :updated, device = :device WHERE revision = :revision RETURNING revision`);
    const edit = db.prepare('UPDATE books SET title = :title, kind = :kind, shelf = :shelf, series = :series, to_read = :to_read WHERE id = :id'), putSeries = db.prepare('UPDATE books SET series = ? WHERE id = ?'), remove = db.prepare('DELETE FROM books WHERE id = ?'), forget = db.prepare('DELETE FROM positions WHERE book = ?');
    const notes = db.prepare('SELECT notes.*, books.title FROM notes JOIN books ON books.id = notes.book WHERE :book IS NULL OR notes.book = :book ORDER BY notes.created DESC');
    const write = db.prepare('INSERT INTO notes (id, book, quote, text, place, created) VALUES (:id, :book, :quote, :text, :place, :created)'), rewrite = db.prepare('UPDATE notes SET text = ? WHERE id = ? AND book = ?'), erase = db.prepare('DELETE FROM notes WHERE id = ? AND book = ?');
    const mark = db.prepare('INSERT INTO bookmarks VALUES (?, ?) ON CONFLICT (book) DO UPDATE SET place = excluded.place'), marked = db.prepare('SELECT place FROM bookmarks WHERE book = ?'), unmark = db.prepare('DELETE FROM bookmarks WHERE book = ?');
    const shelves = db.prepare('SELECT name FROM shelves ORDER BY name COLLATE NOCASE'), addShelf = db.prepare('INSERT OR IGNORE INTO shelves VALUES (?)'), removeShelf = db.prepare('DELETE FROM shelves WHERE name = ?');
    const setting = db.prepare('SELECT value FROM settings WHERE name = ?'), keep = db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value'), putAt = db.prepare('UPDATE books SET place = ? WHERE id = ?');
    const chat = db.prepare('SELECT * FROM chats WHERE id = ?'), chats = db.prepare('SELECT chats.id, chats.title, chats.book, chats.options, chats.updated, books.title AS book_title FROM chats LEFT JOIN books ON books.id = chats.book ORDER BY chats.updated DESC');
    const putChat = db.prepare('INSERT INTO chats VALUES (:id, :title, :book, :options, :updated) ON CONFLICT (id) DO UPDATE SET options = :options, updated = :updated'), dropChat = db.prepare('DELETE FROM chats WHERE id = ?');
    const messages = db.prepare('SELECT * FROM messages WHERE chat = ? ORDER BY created, rowid'), say = db.prepare('INSERT INTO messages VALUES (:id, :chat, :role, :text, :sources, :model, :created)');
    const whole = row => row && { ...row, place: JSON.parse(row.place || 'null') };
    return {
        db,
        /** All of it or nothing. */
        atOnce(run) { db.exec('BEGIN'); try { run(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; } },
        shelves: () => shelves.all().map(({ name }) => name),
        addShelf: name => addShelf.run(name),
        removeShelf: name => removeShelf.run(name).changes > 0,
        setting: (name, otherwise) => JSON.parse(setting.get(name)?.value ?? JSON.stringify(otherwise)),
        keepSetting: (name, value) => keep.run(name, JSON.stringify(value)),
        /** Books that `ids` does not name stand before them, as new ones. */
        setOrder(ids) { this.atOnce(() => { db.exec('UPDATE books SET place = NULL'); ids.forEach((id, i) => putAt.run(i, id)); }); },
        editBook: book => edit.run({ id: book.id, title: book.title, kind: book.kind, shelf: book.shelf, series: book.series ?? null, to_read: book.to_read }),
        setSeries(ids, value) { this.atOnce(() => { for (const id of ids) putSeries.run(value, id); }); },
        removeBook: id => remove.run(id),
        forgetPosition: id => forget.run(id),
        notes: (book = null) => notes.all({ book }).map(whole),
        addNote(note) { write.run({ ...note, place: JSON.stringify(note.place) }); return whole(notes.all({ book: note.book }).find(row => row.id === note.id)); },
        editNote: (book, id, text) => rewrite.run(text, id, book).changes > 0,
        removeNote: (book, id) => erase.run(id, book).changes > 0,
        bookmark: id => JSON.parse(marked.get(id)?.place || 'null'),
        setBookmark: (id, place) => { if (place) mark.run(id, JSON.stringify(place)); else unmark.run(id); },
        chats: () => chats.all(),
        chat: id => { const row = chat.get(id); return row && { ...row, options: JSON.parse(row.options) }; },
        keepChat({ updated = Date.now(), ...kept }) { putChat.run({ id: kept.id, title: kept.title, book: kept.book, options: JSON.stringify(kept.options), updated }); return this.chat(kept.id); },
        removeChat(id) { this.atOnce(() => { db.prepare('DELETE FROM undo WHERE turn IN (SELECT id FROM messages WHERE chat = ?)').run(id); dropChat.run(id); }); },
        messages: id => messages.all(id).map(row => ({ ...row, sources: JSON.parse(row.sources) })),
        addMessage({ sources = [], model = null, created = Date.now(), ...said }) { say.run({ ...said, sources: JSON.stringify(sources), model, created }); return { ...said, sources, model, created }; },
        books: () => all.all(),
        book: id => one.get(id),
        addBook: book => { add.run({ kind: null, source_name: null, to_read: 0, text_file: null, cover: null, shelf: null, series: null, place: null, added: Date.now(), ...book }); return one.get(book.id); },
        setText: (id, file, own) => text.run(file, own ? 1 : 0, id),
        setCover: (id, file) => cover.run(file, id),
        /** A place that something else than a reader's page has put there counts as a newer one. */
        position(book) { const row = position.get(book); return row ? { ...row, place: JSON.parse(row.place), device: JSON.parse(row.device || 'null') } : null; },
        savePosition({ book, place, progress, revision, device = null, updated = Date.now() }) { return save.get({ book, place: JSON.stringify(place), progress, revision, updated, device: device && JSON.stringify(device) })?.revision || null; }
    };
}
