// A server with an empty library of its own, and small books to put in it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fauxProvider } from '@earendil-works/pi-ai';
import { Accounts } from '../ai/accounts.mjs';
import { createApp } from '../server/app.mjs';
import { toEpub } from '../document/epub.mjs';

export async function startServer(t, more = {}) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-')), app = createApp({ folder, ...more });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    t.after(async () => { await app.close(); fs.rmSync(folder, { recursive: true, force: true }); });
    const site = `http://127.0.0.1:${app.server.address().port}`;
    const call = async (method, address, body, headers) => { const response = await fetch(`${site}/api${address}`, { method, body: body === undefined || body instanceof Uint8Array ? body : JSON.stringify(body), headers }); return { status: response.status, headers: response.headers, json: await response.clone().json().catch(() => null), bytes: Buffer.from(await response.arrayBuffer()) }; };
    return { folder, site, call, store: app.store };
}

/** Accounts with one model, which says what `model.setResponses` gives it. */
export async function fauxAccounts(t) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-ai-')), accounts = new Accounts(home), model = fauxProvider({ models: [{ id: 'm', name: 'M' }] });
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    (await accounts.runtime).registerNativeProvider(model.provider);
    accounts.providers = { [model.provider.id]: { name: 'Deneme' } };
    return { accounts, model };
}

/** A PDF of plain pages; each page is a list of [text, x, y, size]. */
export function makePdf(pages) {
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>'];
    for (const [i, lines] of pages.entries()) {
        const drawn = lines.map(([text, x, y, size = 11]) => `BT /F1 ${size} Tf ${x} ${y} Td (${text.replace(/[()\\]/gu, '\\$&')}) Tj ET`).join('\n');
        objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 600] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`, `<< /Length ${drawn.length} >>\nstream\n${drawn}\nendstream`);
    }
    let file = '%PDF-1.4\n';
    const places = objects.map((object, i) => { const at = file.length; file += `${i + 1} 0 obj\n${object}\nendobj\n`; return at; }), end = file.length;
    return Buffer.from(`${file}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${end}\n%%EOF`, 'latin1');
}

const SENTENCE = 'The lamp stood by the window and the rain went on through the night without a pause.';
export function makeEpub({ title = 'Lamba', chapters = 3, paragraphs = 40 } = {}) {
    const blocks = [], contents = [];
    for (let c = 1; c <= chapters; c += 1) {
        const id = `b${blocks.length + 1}`;
        blocks.push({ id, type: 'heading', level: 1, page: c, inlines: [{ text: `Chapter ${c}` }] });
        contents.push({ title: `Chapter ${c}`, level: 1, page: c, block: id });
        for (let p = 1; p <= paragraphs; p += 1) blocks.push({ id: `b${blocks.length + 1}`, type: 'paragraph', page: c, inlines: [{ text: `${c}.${p} ${SENTENCE} ${SENTENCE}` }] });
    }
    return toEpub({ document: { title, blocks, contents, pages: Array.from({ length: chapters }, () => ({ width: 420, height: 600 })), measures: { indent: 1.4 } }, images: new Map() }, { id: 'urn:test', title });
}
