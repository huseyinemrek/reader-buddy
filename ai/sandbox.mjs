// The terminal a model works in: a shell over all of the reader's books and data, with the internet, and nothing else of this computer.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [BOX, UNDO] = ['box.mjs', 'undo.mjs'].map(name => path.join(import.meta.dirname, name)), SECONDS = 20, HEAP_MB = 256, AT_ONCE = 2, LONGEST_COMMAND = 8000;
const HEAD = 14000, TAIL = 4000;   // the letters kept of a long output: its beginning and its end
const SHELL = fs.realpathSync(fileURLToPath(import.meta.resolve('just-bash'))), MODULES = SHELL.slice(0, SHELL.lastIndexOf('node_modules') + 'node_modules'.length);

/** Lets `most` tasks run at once; the others wait their turn. */
function gate(most) {
    const waiting = [];
    let running = 0;
    return async task => {
        if (running >= most) await new Promise(resolve => waiting.push(resolve)); else running += 1;
        try { return await task(); } finally { if (waiting.length) waiting.shift()(); else running -= 1; }
    };
}
const inTurn = gate(AT_ONCE);

/** The beginning and the end of a long text, cut at line ends. */
export function shorten(text, head = HEAD, tail = TAIL) {
    if (text.length <= head + tail) return text;
    const from = text.lastIndexOf('\n', head) + 1 || head, to = text.indexOf('\n', text.length - tail) + 1 || text.length - tail;
    return `${text.slice(0, from)}[… ${to - from} letters left out; use a narrower command or count with wc -l …]\n${text.slice(to)}`;
}

function runBox(request, signal) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['--permission', ...[BOX, UNDO, MODULES, request.folder, ...Object.values(request.talks), `${request.database}*`].map(place => `--allow-fs-read=${place}`), `--allow-fs-write=${request.database}*`, `--max-old-space-size=${HEAP_MB}`, '--no-warnings', BOX],
            { stdio: ['pipe', 'pipe', 'ignore'], env: {}, signal, killSignal: 'SIGKILL', timeout: (SECONDS + 2) * 1000 });   // none of the server's settings or keys
        try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch { /* It has already ended. */ }
        let out = '';
        child.stdout.setEncoding('utf8').on('data', part => { out += part; });
        child.stdin.on('error', () => { /* The box ended before it read the command; `close` tells. */ });
        child.on('error', reject);
        child.on('close', () => { try { resolve(JSON.parse(out)); } catch { resolve({ stdout: '', stderr: `The command was stopped: it took more than ${SECONDS} seconds or too much memory. Use a narrower one.`, exitCode: 137 }); } });
        child.stdin.end(JSON.stringify({ ...request, shell: pathToFileURL(SHELL).href, seconds: SECONDS }));
    });
}

/**
 * Runs `command` in /library, where books/ is `folder`, `talks` (name -> folder) are the sessions with models, `files` (name -> text) lie beside it, and `sql` works on `database`.
 * Gives { text, changed }: what a model is told, and whether anything has been changed under `turn` (undo.mjs puts it back).
 */
export async function runCommand({ command, folder, talks = {}, database, turn, files = {}, signal }) {
    const text = String(command || '').trim();
    if (!text || text.length > LONGEST_COMMAND) return { text: `A command has 1 to ${LONGEST_COMMAND} letters.`, changed: false };
    const { stdout, stderr, exitCode, changed = false } = await inTurn(() => runBox({ command: text, folder: fs.realpathSync(folder), talks: Object.fromEntries(Object.entries(talks).map(([name, place]) => [name, fs.realpathSync(place)])), database: fs.realpathSync(database), turn, files }, signal));
    return { text: [shorten(stdout.trimEnd()), shorten(stderr.trim(), 2000, 500), exitCode > 1 ? `[exit code ${exitCode}]` : ''].filter(Boolean).join('\n') || '(no output)', changed };
}
