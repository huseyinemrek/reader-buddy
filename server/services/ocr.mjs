// Text for PDFs that are only pictures of pages. The engine (document/scan) is a program of its own that takes a PDF and gives the
// same PDF with its words behind the pictures. One runs at a time.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ENGINE = path.join(import.meta.dirname, '../../document/scan/cli.mjs'), MARK = '__READER_IPC__';
export const PAGES = /^\d{1,5}(?:-\d{1,5})?(?:,\d{1,5}(?:-\d{1,5})?)*$/u;

/** The queue of the whole server. shortcut: the queue lives in memory; keep it in the database when a restart may not lose waiting books. */
export function createOcr({ engine = ENGINE } = {}) {
    const jobs = new Map();   // the last job of each book: { pages, state, stage, done, total, error }
    let turn = Promise.resolve();
    const end = ({ child }) => {
        if (!child?.pid) return;
        if (process.platform === 'win32') { execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], () => { /* It has ended. */ }); return; }
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* It has ended. */ }
    };
    function make(job, input, output) {
        return new Promise((resolve, reject) => {
            const options = job.pages ? [`--pages=${job.pages}`] : [];
            const child = job.child = spawn(process.execPath, [engine, input, output, ...options], { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });   // a group of its own: its Python ends with it
            let rest = '', said = '';
            child.stderr.setEncoding('utf8').on('data', part => {
                const lines = (rest + part).split('\n');
                rest = lines.pop();
                for (const line of lines) if (line.startsWith(MARK)) Object.assign(job, JSON.parse(line.slice(MARK.length)).progress); else said = (said + line + '\n').slice(-2000);
            });
            child.on('error', reject);
            child.on('close', code => { if (code === 0 && fs.existsSync(output)) resolve(); else reject(new Error(/^\w*Error: (.+)$/mu.exec(said)?.[1] || 'Metin çıkarma programı durdu.')); });
        });
    }
    const show = job => job && { pages: job.pages, state: job.state, stage: job.stage, done: job.done, total: job.total, error: job.error };
    return {
        installed: () => fs.existsSync(engine),
        status: key => show(jobs.get(key)) || null,
        /** Adds a book (its `key`) to the queue; false when it is in it already. `done()` runs when `output` is there. */
        start({ key, input, output, done, pages }) {
            if (['waiting', 'working'].includes(jobs.get(key)?.state)) return false;
            const job = { pages, state: 'waiting' };
            jobs.set(key, job);
            turn = turn.then(async () => {
                if (job.state !== 'waiting') return;
                job.state = 'working';
                try { await make(job, input, output); if (job.state === 'working') { await done(); job.state = 'done'; } }
                catch (error) { if (job.state === 'working') Object.assign(job, { state: 'failed', error: error.message }); }
                finally { if (job.state !== 'done') fs.rmSync(output, { force: true }); }
            });
            return true;
        },
        cancel(key) { const job = jobs.get(key); if (!['waiting', 'working'].includes(job?.state)) return; job.state = 'cancelled'; end(job); }
    };
}
