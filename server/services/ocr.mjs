// Text for PDFs that are only pictures of pages. The engine (document/scan) is a program of its own that takes a PDF and gives the
// same PDF with its words behind the pictures. The queue is one for the whole server and lives in a database: what waited or was
// being read when the server stopped goes on when it starts, from the page it had come to. A book is read here, one at a time, or
// at `home`: by the reader's own computer, which asks for work (worker/home.mjs).
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hasPython } from '../../document/scan/reader.mjs';

const ENGINE = path.join(import.meta.dirname, '../../document/scan/cli.mjs'), MARK = '__READER_IPC__';
const LEASE = 120000, SEEN = 90000;   // a home computer that is silent this long has lost its book; it is there while it asks
export const PAGES = /^\d{1,5}(?:-\d{1,5})?(?:,\d{1,5}(?:-\d{1,5})?)*$/u;
const SCHEMA = `CREATE TABLE IF NOT EXISTS jobs (
  number INTEGER PRIMARY KEY AUTOINCREMENT, reader TEXT NOT NULL, book TEXT NOT NULL, input TEXT NOT NULL, output TEXT NOT NULL, pages TEXT, place TEXT NOT NULL CHECK (place IN ('here', 'home')),
  state TEXT NOT NULL CHECK (state IN ('waiting', 'working', 'done', 'failed', 'cancelled')), stage TEXT, done INTEGER, total INTEGER, error TEXT, token TEXT, until INTEGER, UNIQUE (reader, book));`;

/** Runs the engine on a PDF; `tell(progress)` hears how far it is. Gives { child, ended }. The pages it has read stay in `output`.part until the end. */
export function runEngine({ engine = ENGINE, input, output, pages, tell }) {
    const child = spawn(process.execPath, [engine, input, output, ...(pages ? [`--pages=${pages}`] : [])], { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });   // a group of its own: its Python ends with it
    const ended = new Promise((resolve, reject) => {
        let rest = '', said = '';
        child.stderr.setEncoding('utf8').on('data', part => {
            const lines = (rest + part).split('\n');
            rest = lines.pop();
            for (const line of lines) if (line.startsWith(MARK)) tell(JSON.parse(line.slice(MARK.length)).progress); else said = (said + line + '\n').slice(-2000);
        });
        child.on('error', reject);
        child.on('close', code => { if (code === 0 && fs.existsSync(output)) resolve(); else reject(new Error(/^\w*Error: (.+)$/mu.exec(said)?.[1] || 'Metin çıkarma programı durdu.')); });
    });
    return { child, ended };
}
export function stopEngine(child) {
    if (!child?.pid) return;
    if (process.platform === 'win32') { execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], () => { /* It has ended. */ }); return; }
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* It has ended. */ }
}

/** `folder` holds the queue; `booksOf(reader)` is the folder of a reader's books; `finished({ reader, book, file })` gives the book its text. `home`: whether a home computer may take books. */
export function createOcr({ engine = ENGINE, folder, booksOf, finished, home = false }) {
    const db = new DatabaseSync(path.join(folder, 'ocr.db'));
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; ${SCHEMA}
        UPDATE jobs SET state = 'waiting' WHERE state = 'working' AND place = 'here'`);
    const one = db.prepare('SELECT * FROM jobs WHERE reader = ? AND book = ?'), byNumber = db.prepare('SELECT * FROM jobs WHERE number = ?');
    const add = db.prepare("INSERT OR REPLACE INTO jobs (reader, book, input, output, pages, place, state) VALUES (:reader, :book, :input, :output, :pages, :place, 'waiting')");
    const next = db.prepare("SELECT * FROM jobs WHERE state = 'waiting' AND place = ? ORDER BY number LIMIT 1");
    const far = db.prepare("UPDATE jobs SET stage = ?, done = ?, total = ? WHERE number = ? AND state = 'working'"), end = db.prepare("UPDATE jobs SET state = ?, error = ?, token = NULL WHERE number = ? AND state = 'working'");
    const at = ({ reader }, name) => path.join(booksOf(reader), name);
    const tidy = job => { for (const name of [job.output, `${job.output}.part`]) fs.rmSync(at(job, name), { force: true }); };
    let running = null, closed = false, seen = 0;

    /** The text is there: the book gets it, unless the reader has stopped it meanwhile. */
    async function deliver(job) {
        if (byNumber.get(job.number)?.state !== 'working') { tidy(job); return; }
        await finished({ reader: job.reader, book: job.book, file: job.output });
        fs.rmSync(at(job, `${job.output}.part`), { force: true });
        end.run('done', null, job.number);
    }
    function fail(job, message) { end.run('failed', message, job.number); tidy(job); }
    async function work() {
        if (running || closed) return;
        const job = next.get('here');
        if (!job) return;
        db.prepare("UPDATE jobs SET state = 'working' WHERE number = ?").run(job.number);
        const { child, ended } = runEngine({ engine, input: at(job, job.input), output: at(job, job.output), pages: job.pages, tell: ({ stage, done, total }) => { if (!closed) far.run(stage ?? null, done ?? null, total ?? null, job.number); } });
        running = { number: job.number, child };
        try { await ended; if (!closed) await deliver(job); }
        catch (error) { if (!closed) fail(job, error.message); }
        running = null;
        void work();
    }
    const leased = (number, token) => { const job = byNumber.get(number); return job && job.state === 'working' && job.place === 'home' && token && job.token === token ? job : null; };
    void Promise.resolve().then(work);

    return {
        installed: () => engine === ENGINE ? hasPython() : fs.existsSync(engine),
        /** Whether a home computer may be asked, and whether one is there now. */
        home: () => home ? { ready: Date.now() - seen < SEEN } : null,
        status(reader, book) { const job = one.get(reader, book); return job ? { pages: job.pages, place: job.place, state: job.state, stage: job.stage, done: job.done, total: job.total, error: job.error } : null; },
        counts: () => Object.fromEntries(db.prepare('SELECT state, COUNT(*) AS n FROM jobs GROUP BY state').all().map(({ state, n }) => [state, n])),
        /** Adds a book to the queue; false when it is in it already. `input` and `output` are files among the reader's books. */
        start({ reader, book, input, output, pages = null, place = 'here' }) {
            if (['waiting', 'working'].includes(one.get(reader, book)?.state)) return false;
            add.run({ reader, book, input, output, pages, place });
            void work();
            return true;
        },
        cancel(reader, book) {
            const job = one.get(reader, book);
            if (!['waiting', 'working'].includes(job?.state)) return;
            db.prepare("UPDATE jobs SET state = 'cancelled', token = NULL WHERE number = ?").run(job.number);
            if (running?.number === job.number) stopEngine(running.child);
            tidy(job);
        },
        /** The book is gone, or (without `book`) everything of the reader. */
        forget(reader, book) {
            for (const job of book ? [one.get(reader, book)].filter(Boolean) : db.prepare('SELECT * FROM jobs WHERE reader = ?').all(reader)) {
                this.cancel(reader, job.book);
                db.prepare('DELETE FROM jobs WHERE number = ?').run(job.number);
            }
        },
        /** For the home computer. A claim is its own until it is silent for LEASE; every word of it makes that anew. */
        claim() {
            seen = Date.now();
            db.prepare("UPDATE jobs SET state = 'waiting', token = NULL WHERE state = 'working' AND place = 'home' AND until < ?").run(seen);
            const job = next.get('home');
            if (!job) return null;
            const token = crypto.randomBytes(24).toString('base64url');
            db.prepare("UPDATE jobs SET state = 'working', token = ?, until = ? WHERE number = ?").run(token, seen + LEASE, job.number);
            return { number: job.number, token, pages: job.pages };
        },
        input(number, token) { const job = leased(number, token); return job && at(job, job.input); },
        progress(number, token, { stage = null, done = null, total = null }) {
            seen = Date.now();
            const job = leased(number, token);
            if (!job) return false;
            db.prepare('UPDATE jobs SET until = ? WHERE number = ?').run(seen + LEASE, number);
            far.run(stage, done, total, number);
            return true;
        },
        /** `write(file)` puts the finished PDF there. */
        async receive(number, token, write) {
            const job = leased(number, token);
            if (!job) return false;
            const file = at(job, `${job.output}.part`);
            try { await write(file); if (!leased(number, token)) return false; fs.renameSync(file, at(job, job.output)); await deliver(job); return true; }
            finally { fs.rmSync(file, { force: true }); }
        },
        /** `again`: the home computer was stopped, and the book waits for it. */
        give(number, token, { error, again }) {
            const job = leased(number, token);
            if (!job) return false;
            if (again) db.prepare("UPDATE jobs SET state = 'waiting', token = NULL WHERE number = ?").run(number); else fail(job, error);
            return true;
        },
        close() { closed = true; stopEngine(running?.child); db.close(); }
    };
}
