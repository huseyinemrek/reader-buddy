// Heavy work with PDFs, in threads of its own so that the server always answers.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import fs from 'node:fs/promises';
import path from 'node:path';

if (!isMainThread) {
    const { convertPdf } = await import('../../document/convert.mjs');
    const { openPdf, drawPage, cut } = await import('../../document/pdf.mjs');
    const { toEpub } = await import('../../document/epub.mjs');
    const { documentHtml } = await import('../../document/html.mjs');
    const { wordsOf } = await import('../../document/words.mjs');
    const { isItsText } = await import('../../document/scan/file.mjs');
    const { fontCss } = await import('../../document/fonts.mjs');
    const open = new Map();   // the PDFs whose pages are being looked at: a book that was read has two
    const have = async file => {
        if (!open.has(file)) {
            open.set(file, { pdf: await openPdf(await fs.readFile(file)), sheets: new Map() });
            if (open.size > 2) { const [[first, { pdf }]] = open; open.delete(first); await pdf.loadingTask.destroy(); }
        }
        return open.get(file);
    };
    const drawn = async (file, number, scaleOf) => {
        const kept = await have(file), key = `${number} ${scaleOf}`;
        if (!kept.sheets.has(key)) {
            const page = await kept.pdf.getPage(number), view = page.getViewport({ scale: 1 }), scale = scaleOf > 10 ? scaleOf / view.width : scaleOf;
            kept.sheets.set(key, { ...await drawPage(page, scale), box: { x0: 0, y0: 0, x1: view.width, y1: view.height } });
            page.cleanup();
            if (kept.sheets.size > 4) kept.sheets.delete(kept.sheets.keys().next().value);
        }
        return kept.sheets.get(key);
    };
    // Its address says where on which page a picture stands: it stays right when the book is read anew, also for a page opened before.
    const pictureName = ({ page, box, lying }) => [`${page}-${Math.round(100 * box.x0) / 100}`, ...[box.y0, box.x1, box.y1].map(value => Math.round(100 * value) / 100), ...(lying ? [lying] : [])].join(',');
    const jobs = {
        async page({ file, number, width }) { const { sheet } = await drawn(file, number, width); return sheet.encode('jpeg', 85); },
        async part({ file, number, width, part }) {
            const page = await (await have(file)).pdf.getPage(number), { sheet } = await drawPage(page, width / page.getViewport({ scale: 1 }).width, part);
            return sheet.encode('jpeg', 88);
        },
        /** What was read of a page stands in its file after the words it had; `before` is the file without it, `own` whether those are wanted. */
        async words({ file, before, own, number }) {
            const of = async name => { const { pdf } = await have(name), page = await pdf.getPage(number); try { return await wordsOf(pdf, page); } finally { page.cleanup(); } };
            const all = await of(file), had = before && await of(before), read = had && all.words.slice(had.words.length), said = words => words.map(([word]) => word).join('');
            return !read?.length ? all : own && isItsText(said(had.words), said(read)) ? had : { ...all, words: read };
        },
        async picture({ file, number, box, lying }) {
            if (number > (await have(file)).pdf.numPages) return null;
            const page = await drawn(file, number, 2), inside = { x0: Math.max(0, box.x0), y0: Math.max(0, box.y0), x1: Math.min(page.box.x1, box.x1), y1: Math.min(page.box.y1, box.y1) };
            return inside.x0 < inside.x1 && inside.y0 < inside.y1 ? (await cut(page, { box: inside, lying })).data : null;
        },
        async epub({ file, folder, target, id, title }) {
            const document = JSON.parse(await fs.readFile(path.join(folder, 'document.json'), 'utf8')), images = new Map();
            for (const block of document.blocks.filter(entry => entry.type === 'figure')) {
                images.set(block.id, await cut(await drawn(file, block.page, 2), block));
            }
            const fonts = await Promise.all(document.fonts.map(async font => ({ ...font, data: await fs.readFile(path.join(folder, font.file)) })));
            await fs.writeFile(target, toEpub({ document, images, fonts }, { id: `urn:ink-reader:${id}`, title }));
        },
        async document({ file, own, folder, base }) {
            const { document, fonts } = await convertPdf(await fs.readFile(file), { own: own && await fs.readFile(own), figures: false }), part = `${folder}.part`;
            await fs.mkdir(part, { recursive: true });
            const html = documentHtml(document.blocks, { placed: true, usualSpace: document.measures.space, image: block => `${base}/${pictureName(block)}`, link: page => `#page-${page}` });
            for (const { file: name, data } of fonts) await fs.writeFile(path.join(part, name), data);
            const { contents, measures, title, pages } = document, style = fontCss(fonts, { at: base, scope: '.document', chosen: ':root[data-font="book"] .document', rest: 'var(--font)' });
            await fs.writeFile(path.join(part, 'content.json'), JSON.stringify({ format: 'pdf', title, pages: pages.length, sizes: pages.map(({ width, height }) => [Math.round(width), Math.round(height)]), contents, measures, html, style }));
            await fs.writeFile(path.join(part, 'document.json'), JSON.stringify(document));
            await fs.rm(folder, { recursive: true, force: true });
            await fs.rename(part, folder);
        }
    };
    // One job at a time: two at once would share the open PDF and write the same files.
    let turn = Promise.resolve();
    parentPort.on('message', ({ id, job, input }) => {
        turn = turn.then(() => jobs[job](input)).then(result => parentPort.postMessage({ id, result }), error => parentPort.postMessage({ id, error: error.message }));
    });
}

/** One thread for whole books, one for the pages a reader is looking at. */
export function startConverter() {
    const lanes = {};
    const lane = name => {
        if (lanes[name]) return lanes[name];
        const worker = new Worker(new URL(import.meta.url)), waiting = new Map();
        const fail = error => { for (const { reject } of waiting.values()) reject(error); delete lanes[name]; };
        worker.on('message', ({ id, result, error }) => { const task = waiting.get(id); waiting.delete(id); if (error) task.reject(new Error(error)); else task.resolve(result); });
        worker.on('error', fail);
        worker.on('exit', () => fail(new Error('Dönüştürme işi durdu.')));
        worker.unref();
        return lanes[name] = { worker, waiting, next: 1 };
    };
    const run = (name, job, input) => new Promise((resolve, reject) => { const own = lane(name), id = own.next++; own.waiting.set(id, { resolve, reject }); own.worker.postMessage({ id, job, input }); });
    return { document: input => run('books', 'document', input), page: input => run('pages', input.part ? 'part' : 'page', input), words: input => run('pages', 'words', input), picture: input => run('pages', 'picture', input), epub: input => run('books', 'epub', input), stop: () => Promise.all(Object.values(lanes).map(({ worker }) => worker.terminate())) };
}
