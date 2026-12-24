import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startServer, makePdf, makeEpub } from './helpers.mjs';

const PDF = makePdf([[['A Small Book', 60, 520, 20], ['It has one page and two lines of text that say very little,', 60, 480], ['and then it ends.', 60, 466]]]);
const place = { block: 'b1', char: 3 };

test('a PDF is read once and opens as text, pictures of its pages and an EPUB', async t => {
    const { call, folder } = await startServer(t), { status, json: book } = await call('POST', '/books?name=kucuk_kitap.pdf', PDF);
    assert.equal(status, 201);
    assert.equal(book.title, 'kucuk kitap');
    const content = await call('GET', `/books/${book.id}/content`);
    assert.match(content.json.html, /<h1[^>]*>A Small Book<\/h1>[\s\S]*say very little, and then it ends\.<\/p>/u);
    assert.equal((await call('GET', `/books/${book.id}/content`, undefined, { 'If-None-Match': content.headers.get('etag') })).status, 304);
    assert.equal((await call('GET', `/books/${book.id}/pages/1?width=400`)).headers.get('content-type'), 'image/jpeg');
    assert.equal((await call('GET', `/books/${book.id}/epub`)).bytes.toString('latin1', 30, 58), 'mimetypeapplication/epub+zip');
    assert.equal((await call('DELETE', `/books/${book.id}`)).status, 200);
    assert.deepEqual(['books', 'covers', 'read'].flatMap(name => fs.readdirSync(path.join(folder, name))), []);
});

test('an EPUB gives its chapters and its contents', async t => {
    const { call } = await startServer(t), { json: book } = await call('POST', '/books?name=x.epub', makeEpub());
    const { json } = await call('GET', `/books/${book.id}/content`);
    assert.equal(book.title, 'Lamba');
    assert.equal(json.chapters.length, 3);
    assert.deepEqual(json.contents.map(({ title, chapter }) => [title, chapter]), [['Chapter 1', 0], ['Chapter 2', 1], ['Chapter 3', 2]]);
    assert.equal((await call('GET', `/books/${book.id}/files/${encodeURIComponent(json.chapters[0].file)}`)).headers.get('content-type'), 'text/plain; charset=utf-8');
});

test('an old tab does not undo a newer place', async t => {
    const { call } = await startServer(t), { json: book } = await call('POST', '/books?name=x.epub', makeEpub()), save = (progress, revision) => call('PUT', `/books/${book.id}/position`, { place, progress, revision });
    assert.equal((await save(10, 0)).json.revision, 1);
    assert.equal((await save(20, 1)).json.revision, 2);
    const late = await save(5, 1);
    assert.equal(late.status, 409);
    assert.equal(late.json.position.progress, 20);
});

test('notes and the bookmark are kept, changed and removed', async t => {
    const { call } = await startServer(t), { json: book } = await call('POST', '/books?name=x.epub', makeEpub()), notes = `/books/${book.id}/notes`;
    const { status, json: note } = await call('POST', notes, { quote: 'the rain', text: '', place });
    assert.equal(status, 201);
    await call('PATCH', `${notes}/${note.id}`, { text: 'yağmur' });
    assert.deepEqual((await call('GET', '/notes')).json.map(entry => [entry.title, entry.quote, entry.text, entry.place]), [['Lamba', 'the rain', 'yağmur', place]]);
    assert.equal((await call('DELETE', `${notes}/${note.id}`)).status, 200);
    assert.equal((await call('DELETE', `${notes}/${note.id}`)).status, 404);
    await call('PUT', `/books/${book.id}/bookmark`, { place });
    assert.deepEqual((await call('GET', `/books/${book.id}/bookmark`)).json, place);
});

test('what does not belong is refused', async t => {
    const { call } = await startServer(t), { json: book } = await call('POST', '/books?name=x.pdf', PDF);
    for (const [status, ...request] of [
        [415, 'POST', '/books?name=x.docx', PDF], [422, 'POST', '/books?name=x.pdf', Buffer.from('hello')], [404, 'GET', '/books/none/content'], [404, 'GET', '/nothing'], [405, 'PUT', '/notes', {}],
        [403, 'DELETE', `/books/${book.id}`, undefined, { Origin: 'http://elsewhere.example' }], [400, 'PATCH', `/books/${book.id}`, { kind: 'film' }], [400, 'POST', `/books/${book.id}/notes`, { quote: '', place }],
        [404, 'GET', `/books/${book.id}/pictures/${encodeURIComponent('../../../ink.db')}`], [400, 'GET', '/books/%E0%A4%A/content']
    ]) assert.equal((await call(...request)).status, status, request.slice(0, 2).join(' '));
    assert.equal((await call('GET', '/books')).json.length, 1);
});

test('ten readers asking for one picture at once all get it', async t => {
    const { call, folder } = await startServer(t), { json: book } = await call('POST', '/books?name=x.pdf', PDF);
    await call('GET', `/books/${book.id}/content`);
    const read = path.join(folder, 'read', fs.readdirSync(path.join(folder, 'read'))[0], 'document.json'), document = JSON.parse(fs.readFileSync(read, 'utf8'));
    document.blocks.push({ id: 'b99', type: 'figure', page: 1, box: { x0: 50, y0: 60, x1: 250, y1: 140 } });
    fs.writeFileSync(read, JSON.stringify(document));
    const answers = await Promise.all(Array.from({ length: 10 }, () => call('GET', `/books/${book.id}/pictures/b99`)));
    assert.deepEqual(answers.map(({ status }) => status), Array(10).fill(200));
});

test('the library keeps its order, its shelves, what is to be read and its covers', async t => {
    const { call } = await startServer(t), add = async name => (await call('POST', `/books?name=${name}.epub`, makeEpub({ title: name, chapters: 1, paragraphs: 1 }))).json, [a, b, c] = [await add('A'), await add('B'), await add('C')];
    await call('PATCH', '/library', { sort: 'own', order: [b.id, a.id] });
    const { json } = await call('GET', '/library');
    assert.equal(json.sort, 'own');
    assert.deepEqual(json.books.map(({ id }) => id), [c.id, b.id, a.id]);   // C is not in the order: it is new
    assert.deepEqual((await call('POST', '/shelves', { name: 'Klasik' })).json, ['Klasik']);
    assert.equal((await call('PATCH', `/books/${a.id}`, { shelf: 'Yok' })).status, 400);
    assert.deepEqual((({ shelf, to_read }) => [shelf, to_read])((await call('PATCH', `/books/${a.id}`, { shelf: 'Klasik', to_read: true })).json), ['Klasik', 1]);
    await call('DELETE', '/shelves/Klasik');
    assert.equal((await call('GET', `/books/${a.id}`)).json.shelf, null);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), withCover = (await call('PUT', `/books/${a.id}/cover`, png)).json;
    assert.equal((await call('GET', withCover.cover.replace('/api', ''))).headers.get('content-type'), 'image/png');
    assert.equal((await call('PUT', `/books/${a.id}/cover`, Buffer.from('<svg/>'))).status, 415);
    assert.equal((await call('DELETE', `/books/${a.id}/cover`)).json.cover, null);
});

test('the text of a scanned PDF is made, added to the book, stopped and taken away', async t => {
    // An engine that does what the real one does for the server: tells its progress, then writes the PDF.
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-ocr-')), engine = path.join(folder, 'engine.mjs');
    t.after(() => fs.rmSync(folder, { recursive: true }));
    fs.writeFileSync(path.join(folder, 'text.pdf'), PDF);
    fs.writeFileSync(engine, `import fs from 'node:fs'; const [, , , output, ...options] = process.argv; if (options.includes('--pages=9')) { console.error('Error: no such page'); process.exit(1); }
        process.stderr.write('\\n__READER_IPC__' + JSON.stringify({ progress: { stage: 'read', done: 1, total: 2 } }) + '\\n'); setTimeout(() => fs.copyFileSync(new URL('text.pdf', import.meta.url), output), options.includes('--pages=2') ? 30000 : 300);`);
    const { call, folder: library } = await startServer(t, { engine }), { json: book } = await call('POST', '/books?name=x.pdf', makePdf([[]])), address = `/books/${book.id}/ocr`;
    const until = async state => { for (let i = 0; i < 100; i += 1) { const { job } = (await call('GET', address)).json; if (job?.state === state) return job; await new Promise(resolve => setTimeout(resolve, 50)); } throw new Error(`never ${state}`); };
    assert.doesNotMatch((await call('GET', `/books/${book.id}/content`)).json.html, /Small Book/u);
    for (const wrong of [{ pages: '1;rm' }, { pages: '--x' }]) assert.equal((await call('POST', address, wrong)).status, 400);
    assert.equal((await call('POST', address, {})).status, 202);
    assert.equal((await call('POST', address, {})).status, 409);
    await until('done');
    assert.match((await call('GET', `/books/${book.id}/content`)).json.html, /Small Book/u);
    assert.equal((await call('GET', `/books/${book.id}/text.pdf`)).status, 200);
    const source = await call('GET', `/books/${book.id}/source.pdf`);
    assert.deepEqual([source.status, source.bytes.equals(makePdf([[]]))], [200, true], 'the PDF that was added can still be had');
    await call('POST', address, { pages: '9' });
    assert.equal((await until('failed')).error, 'no such page');
    await call('POST', address, { pages: '2' }); assert.equal((await until('working')).pages, '2');
    await call('DELETE', address); await until('cancelled');
    assert.match((await call('GET', `/books/${book.id}/content`)).json.html, /Small Book/u, 'the text from before is still there');
    await call('DELETE', address);
    assert.doesNotMatch((await call('GET', `/books/${book.id}/content`)).json.html, /Small Book/u);
    assert.deepEqual(fs.readdirSync(path.join(library, 'books')), [`${book.id}.pdf`]);
});

test('a page that borrows this address is refused', async t => {
    const { site } = await startServer(t);
    const status = await new Promise(resolve => http.get(`${site}/api/chats`, { headers: { Host: 'evil.example' } }, answer => { answer.resume(); resolve(answer.statusCode); }));
    assert.equal(status, 403);
});
