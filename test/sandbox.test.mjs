import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../server/models/store.mjs';
import { runCommand, shorten } from '../ai/sandbox.mjs';
import { undo } from '../ai/undo.mjs';

function library(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-box-')), folder = path.join(root, 'books'), store = openStore(root);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'B1 Dune.txt'), 'the spice\nthe worm\n'); fs.writeFileSync(path.join(folder, 'B2 Emma.txt'), 'the ball\n'); fs.writeFileSync(path.join(root, 'secret.txt'), 'key');
    store.addShelf('Klasik');
    for (const [id, title] of [['a', 'Dune'], ['b', 'Emma']]) store.addBook({ id, title, format: 'epub', file: `${id}.epub`, shelf: 'Klasik' });
    store.addNote({ id: 'n', book: 'a', quote: "spice's", text: 'öz', place: null, created: 1 });
    t.after(() => { store.db.close(); fs.rmSync(root, { recursive: true }); });
    const tell = more => runCommand({ folder, database: path.join(root, 'ink.db'), turn: 'one', files: { 'guide.md': '# Books' }, ...more });
    return { root, folder, store, tell, run: async (command, more) => (await tell({ command, ...more })).text };
}
const everything = ({ db }) => ['books', 'shelves', 'notes', 'positions', 'settings'].map(name => db.prepare(`SELECT * FROM ${name} ORDER BY 1`).all());

test('a model searches and counts across the books', { concurrency: true }, async t => {
    const { run, folder } = library(t);
    assert.equal(await run("grep -c the books/*.txt | sort -t: -k2 -rn"), 'books/B1 Dune.txt:2\nbooks/B2 Emma.txt:1');
    assert.equal(await run('cat guide.md'), '# Books');
    await run('rm books/*');
    assert.equal(fs.readdirSync(folder).length, 2, 'the texts are copies; the shell writes in memory');
});
test('it reads the sessions with models, and cannot change them', { concurrency: true }, async t => {
    const { root, run } = library(t), talks = { 'sessions/calls': path.join(root, 'calls') };
    fs.mkdirSync(talks['sessions/calls']); fs.writeFileSync(path.join(root, 'calls', 'one.jsonl'), 'a blue lamp');
    assert.equal(await run('grep -r blue sessions; ls', { talks }), 'sessions/calls/one.jsonl:a blue lamp\nbooks\nguide.md\nsessions');
    await run('rm -r sessions/calls/one.jsonl', { talks });
    assert.deepEqual(fs.readdirSync(talks['sessions/calls']), ['one.jsonl']);
    assert.doesNotMatch(await run('cat sessions/calls/../../secret.txt sessions/secret.txt', { talks }), /^key/u);
});
test('it reads and changes all the data, and a whole turn is undone', { concurrency: true }, async t => {
    const { store, run, tell } = library(t), before = everything(store);
    assert.equal(JSON.parse(await run(`sql "SELECT title FROM books WHERE shelf = 'Klasik' ORDER BY title"`))[1].title, 'Emma');
    assert.equal((await tell({ command: 'sql "SELECT 1"' })).changed, false);
    const { text, changed } = await tell({ command: `echo "UPDATE books SET title = 'Çöl' WHERE id = 'a'; -- next\n INSERT INTO shelves VALUES ('Yeni'); DELETE FROM shelves WHERE name = 'Klasik'; REPLACE INTO settings VALUES ('sort', '\\"title\\"');" | sql` });
    assert.deepEqual([text.match(/rows changed/gu)?.length, changed], [4, true], text);
    await run(`sql "DELETE FROM books WHERE id = 'a'"`);
    assert.deepEqual([store.book('a'), store.notes().length, store.book('b').shelf, store.shelves()], [undefined, 0, null, ['Yeni']]);
    store.editBook({ ...store.book('b'), title: "Emma'm" });   // the reader's own change, meanwhile
    store.addBook({ id: 'c', title: 'Yeni', format: 'epub', file: 'c.epub' });   // takes no number of a book that comes back
    assert.ok(undo(store.db, 'one') > 5);
    assert.equal(store.book('b').title, "Emma'm");
    store.editBook({ ...store.book('b'), title: 'Emma' }); store.removeBook('c');
    assert.deepEqual(everything(store), before);
    assert.equal(undo(store.db, 'one'), 0);
});
test('a wrong statement changes nothing, and the tables keep their shape', { concurrency: true }, async t => {
    const { store, run } = library(t), before = everything(store);
    assert.match(await run(`sql "DELETE FROM notes; SELECT nope FROM books"`), /no such column/u);
    for (const command of ['DROP TABLE books', '/* x */ -- y\n ATTACH \'/etc/x\' AS x', 'DELETE FROM notes; COMMIT', 'PRAGMA writable_schema = 1']) assert.match(await run(`sql "${command}"`), /Only data/u, command);
    assert.deepEqual(everything(store), before);
});
test('it reaches no other file and no address of this network', { concurrency: true }, async t => {
    const { run, root } = library(t), site = http.createServer((_, response) => response.end('inside')).listen(0, '127.0.0.1');
    t.after(() => site.close());
    assert.equal(await run('cat "books/B2 Emma.txt"'), 'the ball');   // the box itself works
    assert.doesNotMatch(await run(`cat ${root}/secret.txt ../secret.txt books/../../secret.txt /etc/passwd`), /key|root:/u);
    const answer = await run(`env; curl -s http://127.0.0.1:${site.address().port}; curl http://localhost:${site.address().port}`);
    assert.doesNotMatch(answer, new RegExp(`inside|${process.env.HOME}`, 'u')); assert.match(answer, /private/iu);
});
test('a command without an end is stopped, and one is stopped by its reader', { concurrency: true }, async t => {
    const { run } = library(t), started = Date.now();
    const [endless] = await Promise.all([run('sql "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) FROM n"'), assert.rejects(run('sleep 9', { signal: AbortSignal.timeout(300) }))]);
    assert.ok(/stopped/u.test(endless) && Date.now() - started < 25000);
});
test('a long output keeps its beginning and its end', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n'), short = shorten(lines, 50, 50);
    assert.match(short, /^line 0\n[\s\S]*letters left out[\s\S]*line 99$/u);
    assert.ok(short.length < 250);
});

test('undoing does not touch what the reader has written over it', { concurrency: true }, async t => {
    const { store, run } = library(t);
    await run(`sql "UPDATE books SET title = 'Model', to_read = 1 WHERE id = 'a'"`);
    store.editBook({ ...store.book('a'), title: 'Benim' });
    undo(store.db, 'one');
    assert.deepEqual([store.book('a').title, store.book('a').to_read], ['Benim', 0]);
});
