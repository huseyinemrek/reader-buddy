import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readWaiting } from '../worker/home.mjs';
import { createAuth } from '../server/middleware/auth.mjs';
import { createApp } from '../server/app.mjs';
import { importAccounts } from '../server/services/import.mjs';
import { libraryFolder, openAccounts } from '../server/models/accounts.mjs';
import { startServer, makePdf, makeEpub } from './helpers.mjs';

const PDF = makePdf([[['A Small Book', 60, 520, 20], ['It has one page and two lines of text that say very little,', 60, 480], ['and then it ends.', 60, 466]]]);
const place = { block: 'b1', char: 3 };

test('without sign-in the site opens by the address of this computer only when the home network is let in', async t => {
    t.mock.method(os, 'networkInterfaces', () => ({ wifi: [{ family: 'IPv4', internal: false, address: '192.168.0.15' }] }));
    const allowed = env => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-home-')), auth = createAuth({ folder, env });
        t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
        return ['localhost:3500', '192.168.0.15:3500', '192.168.0.16:3500', 'elsewhere.example'].map(auth.hostAllowed);
    };
    assert.deepEqual(allowed({}), [true, false, false, false]);
    assert.deepEqual(allowed({ HOME_NETWORK: 'true' }), [true, true, false, false]);
});

test('a page may ask Microsoft for its voice, which Edge does by itself', async t => {
    const server = await startServer(t), page = await fetch(server.site);
    assert.match(page.headers.get('content-security-policy'), /connect-src 'self' wss:\/\/speech\.platform\.bing\.com/u);
});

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

test('a picture is asked for by its place on the page, so a book read anew gives the same one; ten readers at once all get it', async t => {
    const { call, folder } = await startServer(t), { json: book } = await call('POST', '/books?name=x.pdf', PDF), picture = place => call('GET', `/books/${book.id}/pictures/${place}`);
    const before = await picture('1-50,60,250.5,140');
    assert.deepEqual([before.status, before.headers.get('content-type')], [200, 'image/jpeg']);
    await call('GET', `/books/${book.id}/content`);
    fs.rmSync(path.join(folder, 'read'), { recursive: true });
    const answers = await Promise.all(Array.from({ length: 10 }, () => picture('1-50,60,250.5,140')));
    assert.ok(answers.every(({ status, bytes }) => status === 200 && bytes.equals(before.bytes)));
    assert.deepEqual(await Promise.all(['9-50,60,250,140', '1-900,900,950,950', '1-250,60,50,140', '0-1,1,2,2', '1-1.2.3,1,2,2', 'b99', 'f12.otf'].map(async place => (await picture(place)).status)), Array(7).fill(404));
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
    assert.equal((await call('PATCH', address, { own: false })).status, 404, 'there is no other text to choose');
    assert.deepEqual(fs.readdirSync(path.join(library, 'books')), [`${book.id}.pdf`]);

    // A book with words of its own opens with them, also after its pages were read; the other text is one choice away.
    const SAID = 'A book with words of its own, which say all that there is to read on its only page.', { json: { id } } = await call('POST', '/books?name=y.pdf', makePdf([[[SAID, 60, 540]]])), at = `/books/${id}/ocr`;
    const opened = async () => /Small Book/u.test((await call('GET', `/books/${id}/content`)).json.html), words = async () => (await call('GET', `/books/${id}/pages/1/words`)).json.words.map(([word]) => word).join(' ');
    await call('POST', at, {});
    for (let i = 0; i < 100 && (await call('GET', at)).json.job.state !== 'done'; i += 1) await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual([(await call('GET', at)).json.own, await opened(), await words()], [true, false, SAID]);
    assert.equal((await call('PATCH', at, { own: 'no' })).status, 400);
    await call('PATCH', at, { own: false });
    assert.deepEqual([(await call('GET', at)).json.own, await opened()], [false, true]);
    await call('PATCH', at, { own: true });
    assert.equal(await opened(), false);
});

test('a book that is being read when the server stops goes on after it starts, and a home computer reads and brings one back', async t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-queue-')), engine = path.join(folder, 'engine.mjs'), home = path.join(folder, 'ink'), secret = 'a-secret';
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    fs.writeFileSync(path.join(folder, 'text.pdf'), PDF); fs.mkdirSync(home);
    // The first run hangs in the middle of the book; the second finds what the first has read.
    fs.writeFileSync(engine, `import fs from 'node:fs'; const [, , , output] = process.argv, part = output + '.part';
        if (output.includes('out.pdf') || fs.existsSync(part)) fs.copyFileSync(new URL('text.pdf', import.meta.url), output); else { fs.writeFileSync(part, '{}'); setInterval(() => {}, 1000); }`);
    const open = async () => {
        const app = createApp({ folder: home, engine, env: { WORKER_SECRET: secret } });
        await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
        const url = `http://127.0.0.1:${app.server.address().port}`, call = async (method, address, body) => { const answer = await fetch(`${url}/api${address}`, { method, body: body instanceof Uint8Array ? body : body && JSON.stringify(body) }); return { status: answer.status, json: await answer.json() }; };
        return { app, url, call };
    };
    const until = async (call, address, state) => { for (let i = 0; i < 200; i += 1) { const { job } = (await call('GET', address)).json; if (job?.state === state) return job; await new Promise(resolve => setTimeout(resolve, 20)); } assert.fail(`never ${state}`); };
    const first = await open(), { json: { id } } = await first.call('POST', '/books?name=x.pdf', makePdf([[]])), { json: { id: other } } = await first.call('POST', '/books?name=y.pdf', makePdf([[], []])), books = path.join(home, 'books');
    await first.call('POST', `/books/${id}/ocr`, {});
    for (let i = 0; i < 200 && !fs.readdirSync(books).some(name => name.endsWith('.part')); i += 1) await new Promise(resolve => setTimeout(resolve, 20));
    await first.app.close();
    const { app, url, call } = await open();
    t.after(() => app.close());
    await until(call, `/books/${id}/ocr`, 'done');
    assert.ok(!fs.readdirSync(books).some(name => name.endsWith('.part')));

    assert.equal((await call('POST', `/books/${other}/ocr`, { place: 'home' })).status, 202);
    assert.deepEqual((({ state, place }) => [state, place])((await call('GET', `/books/${other}/ocr`)).json.job), ['waiting', 'home']);
    await assert.rejects(readWaiting({ url, secret: 'wrong', engine, say: () => {} }), { status: 401 });
    assert.equal(await readWaiting({ url, secret, engine, say: () => {} }), 1);
    assert.equal((await call('GET', `/books/${other}/ocr`)).json.job.state, 'done');
    assert.match((await call('GET', `/books/${other}/content`)).json.html, /Small Book/u);
    // A book the reader has stopped is not taken from the home computer any more.
    await call('POST', `/books/${other}/ocr`, { place: 'home' });
    const claimed = await (await fetch(`${url}/api/compute/claim`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } })).json();
    await call('DELETE', `/books/${other}/ocr`);
    assert.equal((await fetch(`${url}/api/compute/jobs/${claimed.job.number}/output`, { method: 'PUT', body: PDF, headers: { Authorization: `Bearer ${secret}`, 'X-Lease': claimed.job.token } })).status, 410);
});

test('a page that borrows this address is refused', async t => {
    const { site } = await startServer(t);
    const status = await new Promise(resolve => http.get(`${site}/api/chats`, { headers: { Host: 'evil.example' } }, answer => { answer.resume(); resolve(answer.statusCode); }));
    assert.equal(status, 403);
});

test('an old server with several accounts: each keeps their own library, and who was shut out stays out', async t => {
    const from = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-old-')), to = path.join(from, 'ink'), old = new DatabaseSync(path.join(from, 'reader.db'));
    t.after(() => fs.rmSync(from, { recursive: true, force: true }));
    old.exec(`CREATE TABLE books (seq INTEGER PRIMARY KEY, id TEXT, user_id TEXT, edition_of TEXT, data TEXT); CREATE TABLE accounts (uid TEXT PRIMARY KEY, data TEXT);
        CREATE TABLE library_shelves (uid TEXT, id TEXT, name TEXT); CREATE TABLE library_shelf_members (uid TEXT, book_id TEXT, shelf_id TEXT); CREATE TABLE library_order (uid TEXT, data TEXT); CREATE TABLE library_to_read (uid TEXT, book_id TEXT);
        CREATE TABLE reader_book_notes (id TEXT, uid TEXT, book_id TEXT, created_at INTEGER, data TEXT); CREATE TABLE reader_chats (id TEXT, uid TEXT, title TEXT, book_id TEXT, provider TEXT, model TEXT, scope_mode TEXT, scope_books TEXT, spoiler_mode TEXT, updated_at INTEGER, character_id TEXT);
        CREATE TABLE reader_chat_messages (seq INTEGER, chat_id TEXT, role TEXT, content TEXT, sources TEXT, provider TEXT, model TEXT, created_at INTEGER);
        CREATE TABLE reader_wikis (uid TEXT, book_id TEXT, scope TEXT, data TEXT); CREATE TABLE reader_wiki_pages (uid TEXT, book_id TEXT, subject TEXT, data TEXT); CREATE TABLE reader_wiki_pictures (uid TEXT, book_id TEXT, subject TEXT, mime TEXT, image BLOB, created_at INTEGER);
        CREATE TABLE reader_characters (id TEXT, uid TEXT, scope TEXT, name TEXT, gender TEXT, voice TEXT, created_at INTEGER); CREATE TABLE reader_character_art (character_id TEXT, style TEXT, mime TEXT, idle BLOB, talk BLOB, blink BLOB, created_at INTEGER);
        CREATE TABLE library_maps (uid TEXT, state TEXT, graph TEXT); CREATE TABLE library_map_versions (uid TEXT, id TEXT, created INTEGER, meta TEXT, graph TEXT); CREATE TABLE library_notes (uid TEXT, book_id TEXT, digest TEXT, data TEXT);`);
    for (const uid of ["o'ne", 'two']) {
        fs.writeFileSync(path.join(from, `${uid}.epub`), makeEpub());
        old.prepare('INSERT INTO books (id, user_id, data) VALUES (?, ?, ?)').run(`book_${uid.length}`, uid, JSON.stringify({ title: `Of ${uid}`, fileName: `${uid}.epub`, bookUrl: `/${uid}.epub`, addedAt: 1 }));
        old.prepare('INSERT INTO accounts VALUES (?, ?)').run(uid, JSON.stringify({ uid, email: null, createdAt: 5, blocked: uid === 'two', blockedAt: uid === 'two' ? 7 : undefined }));
        old.prepare('INSERT INTO library_shelves VALUES (?, ?, ?)').run(uid, 's', `Shelf of ${uid}`);
        old.prepare('INSERT INTO reader_chats VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, NULL)').run(`chat-${uid}`, uid, `Chat of ${uid}`, 'gpt', 'm', 'all', '[]', 'reading');
        old.prepare('INSERT INTO reader_characters VALUES (?, ?, ?, ?, NULL, NULL, 1)').run(`c-${uid}`, uid, 's', uid);
        old.prepare('INSERT INTO reader_character_art VALUES (?, ?, ?, ?, ?, ?, 1)').run(`c-${uid}`, 'svg', 'image/svg+xml', Buffer.from('a'), Buffer.from('b'), Buffer.from('c'));
    }
    old.close();
    importAccounts(from, to);
    for (const uid of ["o'ne", 'two']) {
        const db = new DatabaseSync(path.join(libraryFolder(to, uid), 'ink.db')), all = (sql) => db.prepare(sql).all().map(row => Object.values(row)[0]);
        assert.deepEqual([all('SELECT title FROM books'), all('SELECT name FROM shelves'), all('SELECT title FROM chats'), all('SELECT character FROM character_pictures')], [[`Of ${uid}`], [`Shelf of ${uid}`], [`Chat of ${uid}`], [`c-${uid}`]]);
        db.close();
    }
    const accounts = openAccounts(to);
    assert.deepEqual([accounts.isBlocked("o'ne"), accounts.isBlocked('two')], [false, true]);
    accounts.close();
});

test('series can be created, renamed, and ungrouped via /api/series and /api/books/:id', async t => {
    const { call } = await startServer(t);
    const a = (await call('POST', '/books?name=alpha.epub', makeEpub({ title: 'Alpha', chapters: 1, paragraphs: 1 }))).json;
    const b = (await call('POST', '/books?name=beta.epub', makeEpub({ title: 'Beta', chapters: 1, paragraphs: 1 }))).json;
    assert.equal((await call('PATCH', '/series', { ids: [], series: 'Yeni seri' })).status, 400);
    assert.equal((await call('PATCH', '/series', { ids: [a.id, b.id], series: '   ' })).status, 400);

    const created = await call('PATCH', '/series', { ids: [a.id, b.id], series: 'Yeni seri' });
    assert.equal(created.status, 200);
    assert.deepEqual(created.json.books.map(book => book.series), ['Yeni seri', 'Yeni seri']);

    const renamed = await call('PATCH', '/series', { ids: [a.id, b.id], series: 'Klasikler' });
    assert.equal(renamed.status, 200);
    assert.deepEqual(renamed.json.books.map(book => book.series), ['Klasikler', 'Klasikler']);

    const removed = await call('PATCH', `/books/${a.id}`, { series: '' });
    assert.equal(removed.status, 200);
    assert.equal(removed.json.series, '');

    const lib = (await call('GET', '/library')).json;
    assert.equal(lib.books.find(x => x.id === a.id).series, '');
    assert.equal(lib.books.find(x => x.id === b.id).series, 'Klasikler');
});
