// node document/scan/cli.mjs book.pdf out.pdf [--pages=1-3,7]: reads the pages of a PDF whole, with reader.py, into out.pdf.
// Pages that were read before keep their reading. Tells how far it is on stderr, as the server hears it from every engine.
import fs from 'node:fs/promises';
import { openPdf } from '../pdf.mjs';
import { readingIn, writeReading } from './file.mjs';
import { DOTS, startReader } from './reader.mjs';

const [input, output, ...options] = process.argv.slice(2), wanted = options.find(option => option.startsWith('--pages='))?.slice(8);
const tell = progress => process.stderr.write(`\n__READER_IPC__${JSON.stringify({ progress })}\n`);

const bytes = await fs.readFile(input), pdf = await openPdf(bytes), had = await readingIn(pdf) || [], views = new Map();
const numbers = wanted ? [...new Set(wanted.split(',').flatMap(part => { const [from, to = from] = part.split('-').map(Number); return Array.from({ length: Math.max(0, Math.min(to, pdf.numPages) - from + 1) }, (_, i) => from + i); }))].filter(number => number > 0) : Array.from({ length: pdf.numPages }, (_, i) => i + 1);
const reader = await startReader();
try {
    tell({ stage: 'extract', done: 0, total: numbers.length });
    const read = new Map(had.map(page => [page.page, page]));
    const draw = async number => { const page = await pdf.getPage(number), drawn = await reader.draw(page); page.cleanup(); return drawn; };
    // While one page is read, the next is drawn.
    let coming = draw(numbers[0]);
    for (const [i, number] of numbers.entries()) {
        const drawn = await coming;
        if (i + 1 < numbers.length) { coming = draw(numbers[i + 1]); coming.catch(() => { /* Told when its turn comes. */ }); }
        read.set(number, { page: number, width: drawn.width, height: drawn.height, ...await reader.look(drawn) });
        tell({ stage: 'read', done: i + 1, total: numbers.length });
    }
    tell({ stage: 'write', done: 0, total: 1 });
    const pages = [...read.values()].sort((a, b) => a.page - b.page);
    for (const number of numbers) views.set(number, (await pdf.getPage(number)).getViewport({ scale: DOTS }));
    const fresh = new Set(numbers), written = await writeReading(bytes, pages, number => fresh.has(number) ? (x, y) => views.get(number).convertToPdfPoint(x, y) : () => [0, 0]);
    await fs.writeFile(output, written);
} finally { await reader.close(); await pdf.loadingTask.destroy(); }
