// One reader's library on disk: the files of the books, and what has been made of them. Readers share nothing, for each has a
// folder and a database of their own.
import fs from 'node:fs';
import path from 'node:path';
import { openStore } from './store.mjs';
import { openWikis } from './wikis.mjs';
import { readEpub } from '../services/epub.mjs';
import { readHtmlBook } from '../services/html-book.mjs';
import { Refusal } from '../http.mjs';
import { BookTexts } from '../../ai/texts.mjs';
import { Accounts } from '../../ai/accounts.mjs';
import { Calls } from '../../ai/calls.mjs';
import { Characters } from '../../ai/characters.mjs';
import { Companion } from '../../ai/companion.mjs';
import { WikiWork } from '../../ai/wiki/work.mjs';
import { createVault } from '../../ai/vault/search.mjs';

const ENGINE = 35;   // rises when books must be read anew
const HTML_BOOK_EXT = /\.(?:html|htm|htmlz|zip)$/iu;
export const NO_COVER = '-';   // the reader took the cover away

export class Library {
    working = new Map(); epubs = new Map();
    /** `reader` is whose library it is; `converter` and `ocr` are the server's; `accounts` stand in for the reader's own ones in tests. */
    constructor({ reader, folder, converter, ocr, accounts }) {
        for (const name of ['books', 'covers', 'read']) fs.mkdirSync(path.join(folder, name), { recursive: true });
        Object.assign(this, { reader, folder, converter, ocr, store: openStore(folder), ownsAccounts: !accounts });
        this.texts = new BookTexts({ folder: path.join(folder, `texts-${ENGINE}`), store: this.store, contentOf: book => this.contentOf(book) });
        this.accounts = accounts || new Accounts(path.join(folder, 'ai'));
        this.wikis = openWikis(this.store);
        this.work = new WikiWork({ store: this.store, texts: this.texts, accounts: this.accounts, wikis: this.wikis, database: path.join(folder, 'ink.db') });
        this.characters = new Characters({ store: this.store, texts: this.texts, wikis: this.wikis, work: this.work });
        this.companion = new Companion({ folder, store: this.store, texts: this.texts, characters: this.characters, accounts: this.accounts });
        this.calls = new Calls({ folder: path.join(folder, 'ai', 'calls'), accounts: this.accounts, store: this.store, texts: this.texts, database: path.join(folder, 'ink.db') });
        this.calls.talks = { 'sessions/calls': this.calls.folder, 'sessions/chats': this.companion.sessions };
        this.calls.chats = () => this.companion.talks();
        this.accounts.calls = this.calls;   // whoever asks a model has the accounts, so nothing is asked unseen
        this.vault = createVault({ store: this.store, folder });
    }
    find(id) { const book = this.store.book(id); if (!book) throw new Refusal(404, 'server.noBook'); return book; }
    /** A file of a book: its own one, or the one with the text that was made. */
    fileOf(book, { text = false } = {}) { return path.join(this.folder, 'books', text && book.text_file || book.file); }
    /** A book as the page is given it. */
    show = ({ file, text_file, own_text, number, ...book }) => ({ ...book, cover: book.cover !== NO_COVER && (book.cover || book.format === 'pdf') ? `/api/books/${book.id}/cover?v=${encodeURIComponent(book.cover || '')}` : null, text: Boolean(text_file) || undefined, making: ['waiting', 'working'].includes(this.ocr.status(this.reader, book.id)?.state) || undefined });
    async epubOf(book) {
        let entry = this.epubs.get(book.id);
        this.epubs.delete(book.id);
        if (!entry) {
            const bytes = await fs.promises.readFile(this.fileOf(book));
            entry = HTML_BOOK_EXT.test(book.file) ? readHtmlBook(bytes, book.source_name || book.file) : readEpub(bytes);
        }
        this.epubs.set(book.id, entry);
        if (this.epubs.size > 3) this.epubs.delete(this.epubs.keys().next().value);   // only the books being read stay open
        return entry;
    }
    /** The folder of a PDF read by the engine; read once, on first opening. */
    async pdfOf(book) {
        const own = book.text_file && book.own_text, target = path.join(this.folder, 'read', `${book.id}-${ENGINE}${own ? '-own' : ''}`);
        if (fs.existsSync(path.join(target, 'content.json'))) return target;
        if (!this.working.has(target)) this.working.set(target, this.converter.document({ file: this.fileOf(book, { text: true }), own: own ? this.fileOf(book) : null, folder: target, base: `/api/books/${book.id}/pictures` }).finally(() => this.working.delete(target)));
        await this.working.get(target);
        return target;
    }
    /** The book has another text now, or none: what was read of it before is read anew. When a text first comes, pages with words of their own keep them. */
    async changeText(id, file) {
        const book = this.store.book(id);
        if (!book) { if (file) await fs.promises.rm(path.join(this.folder, 'books', file), { force: true }); return; }
        this.store.setText(id, file, file && (!book.text_file || book.own_text));
        for (const name of await fs.promises.readdir(path.join(this.folder, 'read'))) if (name.startsWith(`${id}-`)) await fs.promises.rm(path.join(this.folder, 'read', name), { recursive: true, force: true });
        await this.texts.forget(book);
        if (book.text_file && book.text_file !== file) await fs.promises.rm(path.join(this.folder, 'books', book.text_file), { force: true });
    }
    /** Which text the book opens with: its own where it has one, or what was read everywhere. */
    async chooseText(book, own) {
        this.store.setText(book.id, book.text_file, own);
        await this.texts.forget(book);
    }
    async contentOf(book) {
        if (book.format === 'pdf') return JSON.parse(await fs.promises.readFile(path.join(await this.pdfOf(book), 'content.json'), 'utf8'));
        const epub = await this.epubOf(book);
        return {
            format: 'epub',
            language: epub.language,
            contents: epub.contents,
            missing: epub.missing,
            direction: epub.direction,
            layout: epub.layout,
            chapterMeta: epub.chapterMeta,
            chapters: epub.chapters.map(file => ({ file, xhtml: epub.text(file) }))
        };
    }
    async addCover(book) {
        const name = `${book.id}.jpg`;
        if (book.format === 'epub') {
            const epub = await this.epubOf(book), bytes = epub.cover && epub.read(epub.cover);
            if (!bytes) return;
            const own = `${book.id}${path.extname(epub.cover).toLowerCase()}`;
            await fs.promises.writeFile(path.join(this.folder, 'covers', own), bytes);
            this.store.setCover(book.id, own);
        } else {
            await fs.promises.writeFile(path.join(this.folder, 'covers', name), await this.converter.page({ file: this.fileOf(book), number: 1, width: 480 }));
            this.store.setCover(book.id, name);
        }
    }
    async changeCover(book, name) {
        this.store.setCover(book.id, name);
        if (book.cover && book.cover !== NO_COVER) await fs.promises.rm(path.join(this.folder, 'covers', book.cover), { force: true });
    }
    close() {
        for (const turn of this.companion.turns.values()) turn.stop();
        this.work.stopAll();
        this.vault?.close();
        if (this.ownsAccounts) Promise.resolve(this.accounts?.close?.()).catch(() => {});
        this.store.db.close();
    }
}
