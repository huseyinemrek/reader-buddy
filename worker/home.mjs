// The home computer reads books for the server: it asks for one, reads it with the engine of this folder (on the graphics card where
// there is one), and brings back the PDF with its text. It only calls out; nothing at home is opened to the net.
//   npm run worker            reads what waits and keeps watching
//   npm run worker -- --once  reads what waits and ends
// Settings (.env.worker, see deploy/README.md): VPS_URL and WORKER_SECRET; with SSH_HOST, SSH_USER and SSH_KEY_FILE it goes through a tunnel instead of VPS_URL.
import { spawn } from 'node:child_process';
import fs, { openAsBlob } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { runEngine, stopEngine } from '../server/services/ocr.mjs';

const WATCH = 15000, TELL = 20000;

/** An SSH tunnel to the server's own port; gives { url, close }. */
async function openTunnel({ SSH_HOST: host, SSH_USER: user = 'ubuntu', SSH_KEY_FILE: key, SSH_PORT: port = '22', SSH_REMOTE_PORT: remote = '3000' }) {
    if (!/^[\w.:-]+$/u.test(host) || host.startsWith('-') || !/^[\w.-]+$/u.test(user) || !key || !fs.existsSync(key)) throw new Error('SSH_HOST, SSH_USER ve var olan bir SSH_KEY_FILE gerekli.');
    const own = await new Promise((resolve, reject) => { const server = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port: free } = server.address(); server.close(() => resolve(free)); }); });
    const child = spawn('ssh', ['-N', '-T', '-i', key, '-p', String(Number(port)), '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=30', '-L', `127.0.0.1:${own}:127.0.0.1:${Number(remote)}`, `${user}@${host}`], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
    const ended = new Promise((_, reject) => { child.on('error', reject); child.on('exit', () => reject(new Error('SSH tüneli açılamadı.'))); }); ended.catch(() => { /* Told below, or by the next call. */ });
    const open = () => new Promise(resolve => { const socket = net.connect(own, '127.0.0.1', () => { socket.destroy(); resolve(true); }).on('error', () => resolve(false)); });
    for (let i = 0; !await Promise.race([open(), ended]); i += 1) { if (i > 100) { child.kill(); throw new Error('SSH tüneli hazır olmadı.'); } await pause(200); }
    return { url: `http://127.0.0.1:${own}`, close: () => child.kill() };
}

/** Reads what waits at `url`; `signal` stops it and leaves the book to be read later. Gives the number of books that were read. */
export async function readWaiting({ url, secret, engine, signal, say = console.log }) {
    const call = (address, { job, ...options } = {}) => fetch(`${url}/api/compute/${address}`, { ...options, headers: { Authorization: `Bearer ${secret}`, ...(job && { 'X-Lease': job.token }), ...options.headers }, redirect: 'error' });
    const post = (address, body, job) => call(address, { job, method: 'POST', body: JSON.stringify(body || {}) });
    const sure = async answer => { if (!answer.ok) throw Object.assign(new Error((await answer.json().catch(() => ({}))).error || `HTTP ${answer.status}`), { status: answer.status }); return answer; };
    for (let count = 0; ; count += 1) {
        if (signal?.aborted) return count;
        const { job } = await (await sure(await post('claim'))).json();
        if (!job) return count;
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-home-')), input = path.join(folder, 'in.pdf'), output = path.join(folder, 'out.pdf'), of = `jobs/${job.number}`;
        let child = null, far = {}, lost = false, told = Promise.resolve();
        const stop = () => stopEngine(child);
        // It says how far it is, also while a page takes long: the server gives the book away when it hears nothing.
        const tell = () => { told = told.then(async () => { const answer = await post(`${of}/progress`, far, job).catch(() => null); if (answer?.status === 410) { lost = true; stop(); } }); }, timer = setInterval(tell, TELL);
        signal?.addEventListener('abort', stop, { once: true });
        try {
            await pipeline(Readable.fromWeb((await sure(await call(`${of}/input`, { job }))).body), fs.createWriteStream(input));
            const run = runEngine({ ...(engine && { engine }), input, output, pages: job.pages, tell: progress => { const page = progress.done !== far.done || progress.stage !== far.stage; far = progress; if (page) tell(); if (page && progress.total) say(`${progress.stage} ${progress.done} / ${progress.total}`); } });
            child = run.child;
            if (signal?.aborted) stop();
            await run.ended;
            clearInterval(timer); await told;
            if (lost) { say('Kitap durdurulmuş ya da başkasına verilmiş; sonuç gönderilmedi.'); continue; }
            await sure(await call(`${of}/output`, { job, method: 'PUT', body: await openAsBlob(output) }));
            say('Kitap okundu ve gönderildi.');
        } catch (error) {
            clearInterval(timer); await told;
            if (lost || error.status === 410) say('Kitap durdurulmuş ya da başkasına verilmiş.');
            else if (signal?.aborted) { await post(`${of}/end`, { again: true }, job).catch(() => { /* The server takes it back by itself. */ }); return count; }
            else { say(`Okunamadı: ${error.message}`); await sure(await post(`${of}/end`, { error: error.message }, job)); }
        } finally { clearInterval(timer); signal?.removeEventListener('abort', stop); fs.rmSync(folder, { recursive: true, force: true }); }
    }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
    const { VPS_URL = '', WORKER_SECRET: secret = '', SSH_HOST } = process.env, stopping = new AbortController();
    if (!secret) { console.error('WORKER_SECRET ayarlı değil (.env.worker).'); process.exit(1); }
    for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => stopping.abort());
    const tunnel = SSH_HOST ? await openTunnel(process.env) : null, url = tunnel?.url || VPS_URL.replace(/\/+$/u, '');
    // The secret goes over the net only where nobody can read along.
    if (!tunnel && !/^(?:https:\/\/|http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$))/u.test(url)) { console.error('VPS_URL https ile başlamalı.'); process.exit(1); }
    console.log('Sunucuya bağlanıldı; okunacak kitap bekleniyor. Durdurmak için Ctrl+C.');
    while (!stopping.signal.aborted) {
        try { await readWaiting({ url, secret, signal: stopping.signal }); }
        catch (error) { console.error(error.message); if (error.status === 401 || error.status === 404) { process.exitCode = 1; break; } }
        if (process.argv.includes('--once')) break;
        await pause(WATCH, null, { signal: stopping.signal }).catch(() => { /* Stopped. */ });
    }
    tunnel?.close();
}
