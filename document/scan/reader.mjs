// The process that looks at pages (reader.py): started once, asked page after page.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { drawPage } from '../pdf.mjs';

export const DOTS = 200 / 72;   // a page is looked at in 200 dots an inch
const HOME = path.join(import.meta.dirname, '../../../local/.venv-ocr');   // shortcut: the Python of the old engine; a folder of its own when that one goes
const PYTHON = process.env.OCR_PYTHON || path.join(HOME, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

/** Whether the Python the pages are read with is on this computer. */
export const hasPython = () => Boolean(process.env.OCR_PYTHON) || existsSync(PYTHON);

export async function startReader() {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ink-scan-')), child = spawn(PYTHON, ['-u', path.join(import.meta.dirname, 'reader.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
    const failed = new Promise((_, reject) => child.on('error', reject)); failed.catch(() => { /* Told by the next answer. */ });
    child.stdin.on('error', () => { /* It has ended: the answer tells. */ });
    const answers = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const next = async () => { const { value, done } = await Promise.race([answers.next(), failed]); if (done) throw new Error('The reader has ended.'); return JSON.parse(value); };
    const ready = next(); ready.catch(() => { /* Told by the first answer. */ });
    return {
        /** A page as a picture in a file, for `look`. */
        async draw(page) { const { sheet } = await drawPage(page, DOTS), image = path.join(folder, `${page.pageNumber}.png`); await fs.writeFile(image, await sheet.encode('png')); return { image, width: sheet.width, height: sheet.height }; },
        /** What the models say of it: { lines, regions }. */
        async look({ image }) { await ready; child.stdin.write(`${JSON.stringify({ image })}\n`); const answer = await next(); await fs.rm(image); return answer; },
        async close() { child.stdin.end(); child.kill(); await fs.rm(folder, { recursive: true, force: true }); }
    };
}
