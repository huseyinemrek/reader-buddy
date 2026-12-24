// The books as plain text files, one paragraph a line, for the model to search. [B3:45] is line 45 of B3.txt.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fold } from '../reader-core/fold.js';

const HEAD = /^=== (page|chapter) (\d+)(?:: (.*))? ===$/u, PATIENCE = 15000, QUOTE = 300;
const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = text => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/giu, (whole, hex, number, name) => hex || number ? String.fromCodePoint(parseInt(hex || number, hex ? 16 : 10)) : SIGNS[name] ?? whole);

/** The paragraphs of a piece of HTML. Takes time with its length. */
export function paragraphs(html) {
    return html.replace(/<pre\b[\s\S]*?<\/pre>/giu, code => code.replace(/\n/gu, '<br>')).replace(/\s+/gu, ' ').replace(/<(script|style|head)\b[\s\S]*?<\/\1>/giu, '').replace(/<math\b[\s\S]*?<annotation[^>]*>([\s\S]*?)<\/annotation>[\s\S]*?<\/math>/giu, '$$$1$$')
        .replace(/<\/?(?:p|div|h[1-6]|li|tr|section|article|blockquote|pre|figcaption|figure|dt|dd|table|ul|ol|hr|br)\b[^>]*>/giu, '\n').replace(/<\/t[dh]>/giu, ' | ').replace(/<[^>]+>/gu, '')
        .split('\n').map(line => decode(line).replace(/\s+/gu, ' ').trim()).filter(Boolean);
}
/** A book's text, from what the reader's page is given of it (GET /api/books/:id/content). */
export function bookText(content) {
    if (content.format === 'epub') return content.chapters.flatMap(({ xhtml }, i) => { const title = content.contents.find(entry => entry.chapter === i)?.title; return [`=== chapter ${i + 1}${title ? `: ${title}` : ''} ===`, ...paragraphs(xhtml)]; }).join('\n');
    let page = 0;
    return content.html.split(/(?=<[a-z]\w*\b[^>]*\bdata-page=")/u).flatMap(part => {
        const own = Number(/^<[^>]*\bdata-page="(\d+)"/u.exec(part)?.[1]) || page, lines = paragraphs(part);
        if (!lines.length || own === page) return lines;
        page = own;
        return [`=== page ${page} ===`, ...lines];
    }).join('\n');
}

export class BookTexts {
    working = new Map(); failed = new Set(); queue = Promise.resolve();
    /** `contentOf(book)` gives what bookText takes. */
    constructor({ folder, store, contentOf }) { Object.assign(this, { folder, store, contentOf }); }

    /** (Without the title, which may change while a model is at work.) */
    name({ number }) { return `B${number}.txt`; }
    /** Has every book's text written, one after the other, waiting a while at most. Gives the names of those not there yet. */
    async prepare(first) {
        await fs.mkdir(this.folder, { recursive: true });
        const books = this.store.books().sort((a, b) => (b.id === first) - (a.id === first)), there = new Set(await fs.readdir(this.folder));
        for (const book of books) {
            const name = this.name(book);
            if (!there.delete(name) && !this.working.has(book.id) && !this.failed.has(book.id)) this.working.set(book.id, this.queue = this.queue.then(() => this.write(book, name)));
        }
        for (const name of there) if (!name.endsWith('.part')) await fs.rm(path.join(this.folder, name), { force: true });   // books that are gone
        let timer;
        await Promise.race([Promise.all(this.working.values()), new Promise(resolve => { timer = setTimeout(resolve, PATIENCE); })]);
        clearTimeout(timer);
        return books.filter(({ id }) => this.working.has(id) || this.failed.has(id)).map(book => this.name(book));
    }
    /** Waits until this one book's text is there. */
    async ready(book) {
        const name = this.name(book);
        await fs.mkdir(this.folder, { recursive: true });
        if (await fs.access(path.join(this.folder, name)).then(() => true, () => false)) return;
        this.failed.delete(book.id);
        if (!this.working.has(book.id)) this.working.set(book.id, this.queue = this.queue.then(() => this.write(book, name)));
        await this.working.get(book.id);
    }
    /**
     * A book's lines with their places: `lines`, the `titles` of its sections, `placeOf(line)` = { section, char } of a line counted from 1, `lineAt(section, char)`,
     * and `share(section, char)`, how much of the book lies before a place (0 to 1).
     */
    async measured(book) {
        await this.ready(book);
        const lines = await this.lines(book), places = [], begins = new Map(), titles = {};
        let section = 0, char = 0, total = 0;
        for (const [i, line] of lines.entries()) {
            const head = HEAD.exec(line);
            if (head) { section = Number(head[2]) - 1; char = 0; begins.set(section, { before: total, line: i + 1 }); if (head[3]) titles[section] = head[3]; }
            places.push({ section, char, head: Boolean(head) });
            if (!head) { char += line.length + 1; total += line.length + 1; }
        }
        const share = (at, letters = 0) => { const begin = begins.get(at); return begin ? Math.min(1, (begin.before + letters) / Math.max(1, total)) : 0; };
        const lineAt = (at, letters = 0) => { let line = begins.get(at)?.line || 1; while (places[line] && places[line].section === at && places[line].char <= letters) line += 1; return line; };
        return { lines, titles, share, lineAt, placeOf: line => places[line - 1] };
    }
    async write(book, name) {
        const file = path.join(this.folder, name);
        try { await fs.writeFile(`${file}.part`, bookText(await this.contentOf(book))); await fs.rename(`${file}.part`, file); }
        catch (error) { this.failed.add(book.id); console.warn('Kitabın metni yazılamadı:', book.id, error.message); }
        finally { this.working.delete(book.id); }
    }
    async forget(book) { this.failed.delete(book.id); await fs.rm(path.join(this.folder, this.name(book)), { force: true }); }
    async lines(book) { return (await fs.readFile(path.join(this.folder, this.name(book)), 'utf8').catch(() => '')).split('\n'); }
    /** The line on which `words` stand in a section (0 is the first), or where that section begins. */
    async lineOf(book, section, words) {
        const lines = await this.lines(book), from = lines.findIndex(line => Number(HEAD.exec(line)?.[2]) === section + 1);
        if (from < 0) return 0;
        const end = lines.findIndex((line, i) => i > from && HEAD.test(line)), start = fold(words).trim().slice(0, 40), at = lines.slice(from, end < 0 ? undefined : end).findIndex(line => start && fold(line).includes(start));
        return from + Math.max(0, at) + 1;
    }
    /** What a citation such as "B3:45" points at, or null when there is no such line. */
    async source(id) {
        const [, number, at] = /^B(\d+):(\d+)$/u.exec(id) || [], book = this.store.books().find(entry => entry.number === Number(number));
        const lines = book ? await this.lines(book) : [], line = lines[at - 1];
        if (!line) return null;
        const head = lines.slice(0, at).findLast(entry => HEAD.test(entry)), [, kind, count, title] = HEAD.exec(head) || [];
        return { id, book: book.id, title: book.title, where: kind === 'page' ? `Sayfa ${count}` : title || `Bölüm ${count || 1}`, section: Number(count || 1) - 1, quote: line === head ? '' : line.slice(0, QUOTE) };
    }
}
