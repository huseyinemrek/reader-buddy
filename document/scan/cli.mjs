// node document/scan/cli.mjs book.pdf out.pdf [--pages=1-3,7]: reads the pages of a PDF whole, with reader.py, into out.pdf.
// Pages that were read before keep their reading. What is read stands page by page in out.pdf.part, so that a stopped reading goes on.
// Tells how far it is on stderr, as the server hears it from every engine.
import fs from 'node:fs/promises';
import os from 'node:os';
import { openPdf } from '../pdf.mjs';
import { readingIn, writeReading } from './file.mjs';
import { DOTS, startReader } from './reader.mjs';

os.setPriority(10);   // whoever is at the site or at this computer comes first; the reader started below takes it over
const [input, output, ...options] = process.argv.slice(2), wanted = options.find(option => option.startsWith('--pages='))?.slice(8);
const tell = progress => process.stderr.write(`\n__READER_IPC__${JSON.stringify({ progress })}\n`);

const bytes = await fs.readFile(input), pdf = await openPdf(bytes), had = await readingIn(pdf) || [], views = new Map();
const numbers = wanted ? [...new Set(wanted.split(',').flatMap(part => { const [from, to = from] = part.split('-').map(Number); return Array.from({ length: Math.max(0, Math.min(to, pdf.numPages) - from + 1) }, (_, i) => from + i); }))].filter(number => number > 0) : Array.from({ length: pdf.numPages }, (_, i) => i + 1);
const part = `${output}.part`, begun = (await fs.readFile(part, 'utf8').catch(() => '')).split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });   // (the last line may be cut short)
const read = new Map([...had, ...begun].map(page => [page.page, page])), there = new Set(begun.map(({ page }) => page)), left = numbers.filter(number => !there.has(number));
await fs.writeFile(part, begun.map(page => `${JSON.stringify(page)}\n`).join(''));
const reader = await startReader();
try {
    tell({ stage: 'extract', done: numbers.length - left.length, total: numbers.length });
    const draw = async number => { const page = await pdf.getPage(number), drawn = await reader.draw(page); page.cleanup(); return drawn; };
    // While one page is read, the next is drawn.
    let coming = left.length ? draw(left[0]) : null;
    for (const [i, number] of left.entries()) {
        const drawn = await coming;
        if (i + 1 < left.length) { coming = draw(left[i + 1]); coming.catch(() => { /* Told when its turn comes. */ }); }
        read.set(number, { page: number, width: drawn.width, height: drawn.height, ...await reader.look(drawn) });
        await fs.appendFile(part, `${JSON.stringify(read.get(number))}\n`);
        tell({ stage: 'read', done: numbers.length - left.length + i + 1, total: numbers.length });
    }
    tell({ stage: 'write', done: 0, total: 1 });
    const pages = [...read.values()].sort((a, b) => a.page - b.page);
    for (const number of numbers) views.set(number, (await pdf.getPage(number)).getViewport({ scale: DOTS }));
    const fresh = new Set(numbers), written = await writeReading(bytes, pages, number => fresh.has(number) ? (x, y) => views.get(number).convertToPdfPoint(x, y) : () => [0, 0]);
    await fs.writeFile(output, written);
} finally { await reader.close(); await pdf.loadingTask.destroy(); }
