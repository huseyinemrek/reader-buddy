// Read-only SQLite store resolution and spoiler-filtering helpers for the Ink Reader MCP server.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function loadDotEnv() {
    const file = path.join(import.meta.dirname, '..', '.env');
    if (!fs.existsSync(file)) return;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/u)) {
        const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/u.exec(line);
        if (!match || process.env[match[1]] !== undefined) continue;
        process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/u, '$2');
    }
}

export function parseCliArgs(argv) {
    const opts = {
        dataDir: process.env.READER_MCP_DATA_DIR || process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data'),
        uid: process.env.READER_MCP_UID || '', email: process.env.READER_MCP_EMAIL || '', explicitUid: Boolean(process.env.READER_MCP_UID)
    };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--data-dir' && argv[i + 1]) opts.dataDir = argv[++i];
        else if (argv[i] === '--uid' && argv[i + 1]) { opts.uid = argv[++i]; opts.explicitUid = true; }
        else if (argv[i] === '--email' && argv[i + 1]) opts.email = argv[++i];
    }
    opts.dataDir = path.resolve(opts.dataDir);
    return opts;
}

function resolveStoreLocation({ dataDir, uid: initialUid, email = '', explicitUid = false }) {
    const root = fs.existsSync(path.join(dataDir, 'ink.db')) || fs.existsSync(path.join(dataDir, 'accounts.db')) ? dataDir : path.join(dataDir, 'ink');
    const accountDb = uid => path.join(root, 'accounts', createHash('sha256').update(uid).digest('hex').slice(0, 32), 'ink.db');
    const localDb = path.join(root, 'ink.db');
    const accountsFile = path.join(root, 'accounts.db');

    if (explicitUid && initialUid) {
        const dbPath = ['local', 'local_user'].includes(initialUid) ? localDb : accountDb(initialUid);
        return { uid: initialUid, dbPath, ambiguous: false, accountCount: 1 };
    }
    if (email) {
        const needle = String(email).trim().toLowerCase();
        let matched = null;
        if (fs.existsSync(accountsFile)) {
            const db = new DatabaseSync(accountsFile, { readOnly: true });
            try { matched = db.prepare('SELECT uid FROM accounts WHERE lower(email) = ? AND deleted_at IS NULL').get(needle)?.uid || null; }
            finally { db.close(); }
        }
        if (!matched) throw new Error(`No account found matching --email "${email}".`);
        return { uid: matched, dbPath: accountDb(matched), ambiguous: false, accountCount: 1 };
    }
    if (fs.existsSync(localDb)) return { uid: 'local', dbPath: localDb, ambiguous: false, accountCount: 1 };
    if (fs.existsSync(accountsFile)) {
        const db = new DatabaseSync(accountsFile, { readOnly: true });
        try {
            const rows = db.prepare('SELECT uid FROM accounts WHERE deleted_at IS NULL').all();
            if (rows.length === 1 && fs.existsSync(accountDb(rows[0].uid))) return { uid: rows[0].uid, dbPath: accountDb(rows[0].uid), ambiguous: false, accountCount: 1 };
            return { uid: 'local', dbPath: localDb, ambiguous: rows.length > 1, accountCount: rows.length };
        } finally { db.close(); }
    }
    return { uid: 'local', dbPath: localDb, ambiguous: false, accountCount: 0 };
}

export function createReadOnlyStore(opts) {
    function withDb(fn) {
        const loc = resolveStoreLocation(opts);
        if (!fs.existsSync(loc.dbPath)) return null;
        const db = new DatabaseSync(loc.dbPath, { readOnly: true });
        try { db.exec('PRAGMA busy_timeout = 5000'); return fn(db, loc); }
        finally { db.close(); }
    }
    async function withDbAsync(fn) {
        const loc = resolveStoreLocation(opts);
        if (!fs.existsSync(loc.dbPath)) return null;
        const db = new DatabaseSync(loc.dbPath, { readOnly: true });
        try { db.exec('PRAGMA busy_timeout = 5000'); return await fn(db, loc); }
        finally { db.close(); }
    }
    const books = () => withDb(db => db.prepare('SELECT books.*, positions.place AS pos_place, positions.progress, positions.updated AS read FROM books LEFT JOIN positions ON positions.book = books.id ORDER BY books.place IS NULL DESC, books.place, books.added DESC').all().map(row => ({ ...row, place: JSON.parse(row.pos_place || 'null') }))) || [];
    const notes = () => withDb(db => db.prepare('SELECT notes.*, books.title FROM notes JOIN books ON books.id = notes.book ORDER BY notes.created DESC').all().map(row => ({ ...row, place: JSON.parse(row.place || 'null') }))) || [];
    const setting = (name, fallback) => withDb(db => JSON.parse(db.prepare('SELECT value FROM settings WHERE name = ?').get(name)?.value ?? JSON.stringify(fallback))) ?? fallback;
    const wikiBookIds = () => new Set(withDb(db => db.prepare('SELECT DISTINCT book FROM wikis WHERE current = 1').all().map(r => r.book)) || []);
    const bookWiki = bookId => withDb(db => {
        const wiki = db.prepare('SELECT * FROM wikis WHERE book = ? AND current = 1').get(bookId);
        if (!wiki) return null;
        const articles = db.prepare('SELECT * FROM wiki_articles WHERE wiki = ? ORDER BY place').all(wiki.id);
        const facts = db.prepare('SELECT * FROM wiki_facts WHERE article = ? ORDER BY place');
        return { ...wiki, articles: articles.map(a => ({ ...a, facts: facts.all(a.id) })) };
    });
    return { resolve: () => resolveStoreLocation(opts), withDbAsync, books, notes, setting, wikiBookIds, bookWiki };
}

export function positionCutoff(book, { page, ratio } = {}) {
    const pdf = book.format === 'pdf';
    if (Number.isFinite(page)) return { pdf, page: Math.max(1, Math.floor(page)), unread: false };
    if (Number.isFinite(ratio)) return { pdf, ratio: Math.max(0, Math.min(1, ratio)), unread: ratio <= 0 };
    const prog = Number(book.progress) || 0;
    if (prog >= 99.5) return { pdf, unlimited: true, unread: false };
    const place = book.place;
    if (!place && prog <= 0) return { pdf, page: 0, section: -1, char: 0, ratio: 0, unread: true };
    if (pdf) return { pdf: true, page: Math.max(1, (place?.section ?? 0) + 1), ratio: prog / 100, unread: !place && prog <= 0 };
    return { pdf: false, section: place?.section ?? 0, char: place?.char ?? 0, ratio: prog / 100, unread: false };
}

function factVisible(fact, cutoff) {
    if (!cutoff || cutoff.unlimited) return true;
    if (cutoff.unread) return false;
    if (cutoff.page != null) return (fact.section + 1) <= cutoff.page;
    if (cutoff.section != null) {
        if (fact.section < cutoff.section) return true;
        if (fact.section > cutoff.section) return false;
        return (fact.char || 0) <= (cutoff.char ?? Infinity);
    }
    return true;
}

export function filterWiki(wiki, book, opts = {}) {
    const spoilerFree = opts.spoilerFree !== false, isFiction = wiki.kind === 'fiction';
    const cutoff = spoilerFree && isFiction ? positionCutoff(book, opts) : { unlimited: true };
    const groups = new Map();
    let hiddenArticles = 0, hiddenParagraphs = 0;
    for (const article of wiki.articles) {
        const shown = article.facts.filter(f => factVisible(f, cutoff));
        hiddenParagraphs += article.facts.length - shown.length;
        if (!shown.length && article.facts.length) { hiddenArticles++; continue; }
        const topic = article.topic || 'Genel';
        if (!groups.has(topic)) groups.set(topic, []);
        groups.get(topic).push({ title: article.title, paragraphs: shown.map(f => ({ text: f.text, source: `${book.format === 'pdf' ? 'P' : 'C'}${f.section + 1}`, quote: f.quote })) });
    }
    return {
        effectiveKind: wiki.kind || 'fiction', hiddenArticles, hiddenParagraphs,
        groups: [...groups.entries()].map(([title, articles]) => ({ title, articles }))
    };
}
