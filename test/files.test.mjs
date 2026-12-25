import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fauxAccounts, startServer } from './helpers.mjs';

test('a reader looks through all they have as folders, and nothing else of the server', async t => {
    const { accounts } = await fauxAccounts(t), { call, store, folder } = await startServer(t, { accounts });
    fs.mkdirSync(path.join(folder, 'books'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'books', 'a.html'), '<script>alert(1)</script>');
    fs.writeFileSync(path.join(folder, 'ai-key.json'), 'secret');
    store.addBook({ id: 'a', title: 'Dune / Çöl', format: 'epub', file: 'a.html' });
    store.addNote({ id: 'n', book: 'a', quote: 'the spice', text: 'öz', place: null, created: 1 });
    store.db.prepare("INSERT INTO wiki_pictures VALUES ('a', 'spice', 'image/svg+xml', ?, 1)").run(Buffer.from('<svg/>'));
    store.db.prepare("INSERT INTO wiki_pages (book, subject, title, language, written, body) VALUES ('a', 'spice', 'Spice', 'tr', 1, 'It is *orange*.')").run();
    const record = await accounts.calls.begin({ kind: 'picture', label: 'Spice', bookId: 'a', provider: 'p', model: 'm' });
    record.manager.appendMessage({ role: 'user', content: 'a spice', timestamp: 1 }); record.manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'done' }], api: 'p', provider: 'p', model: 'm', stopReason: 'stop', usage: {}, timestamp: 2 });
    record.end();
    await accounts.calls.keepPicture(record.id, Buffer.from('RIFF0000WEBP'));

    store.db.prepare("INSERT INTO chats (id, title, updated) VALUES ('old', 'Eski', 1), ('new', 'Yeni', 2)").run();
    store.addMessage({ id: 'm', chat: 'old', role: 'user', text: 'selam' });
    fs.writeFileSync(path.join(folder, 'ai', 'chats', `${crypto.createHash('sha256').update('new').digest('hex').slice(0, 32)}.jsonl`), '{"type":"session"}\n');

    const list = async place => (await call('GET', `/files?path=${encodeURIComponent(place)}`)).json, names = async place => (await list(place)).entries.map(({ title }) => title);
    const get = (place, more = '') => call('GET', `/files/content?path=${encodeURIComponent(place)}${more}`);
    assert.deepEqual((await list('')).entries.map(({ name }) => name), ['books', 'texts', 'notes', 'wiki', 'map', 'characters', 'chats', 'calls']);
    assert.deepEqual(await names('books'), ['Dune / Çöl.html']);
    assert.deepEqual((await list('wiki/a')).trail.map(({ title }) => title).slice(2), ['Dune / Çöl']);
    assert.match((await get(`wiki/a/pages/${(await list('wiki/a/pages')).entries[0].name}`)).bytes.toString(), /# Spice\n\nIt is \*orange\*/u);
    const wiki = Number(store.db.prepare("INSERT INTO wikis (book, kind, language, created) VALUES ('a', 'fiction', 'tr', 1)").run().lastInsertRowid);
    store.db.prepare("INSERT INTO wiki_articles (wiki, place, topic, title) VALUES (?, 0, 'Things', 'Sand')").run(wiki);
    assert.deepEqual(await names('wiki/a/entries'), ['Sand.md', 'Spice.md']);
    assert.match((await get('notes/a.md')).bytes.toString(), /> the spice\n\nöz/u);
    assert.deepEqual((await names('chats')).sort(), ['Eski.md', 'Yeni.jsonl']);
    assert.match((await get('chats/old.md')).bytes.toString(), /selam/u);
    assert.deepEqual((await names('calls')).map(name => name.split('.').at(-1)), ['jsonl', 'webp']);
    assert.match((await get(`calls/${record.id}.jsonl`)).bytes.toString(), /a spice/u);

    // What could run in the site's name is only ever saved; a way out of the tree leads nowhere.
    for (const place of ['books/a.html', `wiki/a/pictures/${(await list('wiki/a/pictures')).entries[0].name}`]) assert.match((await get(place)).headers.get('content-disposition'), /^attachment/u);
    assert.equal((await get(`calls/${record.id}-1.webp`)).headers.get('content-disposition'), null);
    for (const place of ['ai-key.json', '../ai-key.json', 'books/../ai-key.json', 'books/..%2Fai-key.json', 'books', 'x']) assert.equal((await get(place)).status, 404, place);
    assert.equal((await call('GET', '/files?path=books/a.html')).status, 404);
});
