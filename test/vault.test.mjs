import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildVault, exportVaultZip, readVaultGraph } from '../ai/vault/obsidian.mjs';
import { createVault } from '../ai/vault/search.mjs';
import { openStore } from '../server/models/store.mjs';
import { openZip } from '../server/services/zip.mjs';
import { createVaultController } from '../server/controllers/vault.mjs';
import { createMcpHandler } from '../tools/mcp.mjs';

function seedLibrary(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-vault-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const store = openStore(dir);
    t.after(() => store.db.close());

    store.addShelf('Fantastik');
    store.addShelf('Bilim');
    store.addBook({ id: 'b1', title: 'Gölge ve Ateş 1', kind: 'book', format: 'pdf', file: 'b1.pdf', shelf: 'Fantastik', added: 100 });
    store.addBook({ id: 'b2', title: 'İşletim Sistemleri', kind: 'book', format: 'epub', file: 'b2.epub', shelf: 'Bilim', added: 200 });
    store.savePosition({ book: 'b1', place: { section: 4, char: 0 }, progress: 25, revision: 0 });
    store.addNote({ id: 'n1', book: 'b1', quote: 'Ateş kulesi kuzeyde yükseldi.', text: 'Kule sınırı', place: { section: 2, char: 0 }, created: 300 });

    const w1 = store.db.prepare("INSERT INTO wikis (book, current, kind, language, model, created) VALUES ('b1', 1, 'fiction', 'Türkçe', 'm', 1000)").run().lastInsertRowid;
    const a1 = store.db.prepare("INSERT INTO wiki_articles (wiki, place, topic, title, character) VALUES (?, 0, 'Yerler', 'Kuzey Kulesi', NULL)").run(w1).lastInsertRowid;
    store.db.prepare("INSERT INTO wiki_facts (article, place, text, quote, section, char) VALUES (?, 0, 'İlk sayfalarda görülen gözcü kulesi.', 'Ateş kulesi', 1, 0)").run(a1);
    store.db.prepare("INSERT INTO wiki_facts (article, place, text, quote, section, char) VALUES (?, 1, 'Son bölümdeki büyük yıkım.', 'Yıkıldı', 20, 0)").run(a1);
    const a2 = store.db.prepare("INSERT INTO wiki_articles (wiki, place, topic, title, character) VALUES (?, 1, 'Karakterler', 'Gizli Suikastçı', 'female')").run(w1).lastInsertRowid;
    store.db.prepare("INSERT INTO wiki_facts (article, place, text, quote, section, char) VALUES (?, 0, 'Sonradan ortaya çıkar.', 'Gölge', 18, 0)").run(a2);

    const w2 = store.db.prepare("INSERT INTO wikis (book, current, kind, language, model, created) VALUES ('b2', 1, 'nonfiction', 'Türkçe', 'm', 1000)").run().lastInsertRowid;
    const a3 = store.db.prepare("INSERT INTO wiki_articles (wiki, place, topic, title, character) VALUES (?, 0, 'Çekirdek', 'Sanal Bellek', NULL)").run(w2).lastInsertRowid;
    store.db.prepare("INSERT INTO wiki_facts (article, place, text, quote, section, char) VALUES (?, 0, 'Sayfalama ile adres çevirir.', 'Sayfa tablosu', 5, 0)").run(a3);

    return { dir, store };
}

test('virtual Obsidian vault builds on demand, exports valid ZIP without disk copies, and solves graph paths', t => {
    const { dir, store } = seedLibrary(t);
    const built = buildVault({ store, language: 'tr' });
    assert.equal(built.bookFiles, 2);
    assert.equal(built.wikiFiles, 3);
    assert.ok(built.files.has('_index.md'));
    assert.equal(fs.existsSync(path.join(dir, 'vaults')), false);

    const zipBytes = exportVaultZip({ store, language: 'tr' });
    const archive = openZip(zipBytes);
    assert.ok(archive.has('.obsidian/graph.json'));
    assert.ok(archive.has('_index.md'));
    assert.ok(archive.names.some(n => n.startsWith('books/') && n.endsWith('.md')));
    assert.ok(archive.names.some(n => n.startsWith('wiki/') && n.endsWith('.md')));

    // Inline backtick wikilinks are ignored in graph parsing.
    built.files.set('wiki/sample.md', '---\ntitle: Sample\n---\n# Sample\nIgnore `[[wiki/kuzey]]`.\n');
    const graph = readVaultGraph(built.files);
    const sample = graph.resolveNode('wiki/sample.md');
    assert.deepEqual(sample.outlinks, []);
    const bookNode = graph.resolveNode('book:b1');
    const wikiNode = graph.nodes.find(n => n.type === 'wiki' && n.bookId === 'b1');
    assert.deepEqual(graph.shortestPath(bookNode.path, wikiNode.path), [bookNode.path, wikiNode.path]);
});

test('SQLite FTS5 and plain-SQLite fallback search notes/wikis, and QMD stays optional', async t => {
    const { dir, store } = seedLibrary(t);
    const hasFts5 = (() => {
        const probe = new DatabaseSync(':memory:');
        try { probe.exec('CREATE VIRTUAL TABLE t USING fts5(x)'); return true; }
        catch { return false; }
        finally { probe.close(); }
    })();
    const expectedEngine = forcePlain => (!forcePlain && hasFts5 ? 'fts5' : 'sqlite');

    for (const forcePlain of [false, true]) {
        const vault = createVault({ store, folder: dir, forcePlain });
        t.after(() => vault.close());
        const status = await vault.status();
        assert.equal(status.engine, expectedEngine(forcePlain));
        assert.equal(status.hybridEnabled, false);

        const hits = await vault.search('sayfalama');
        assert.equal(hits.engine, expectedEngine(forcePlain));
        assert.ok(hits.results.some(r => r.bookId === 'b2' && r.neighbors.length >= 1));

        // Turkish character folding works in search.
        const trHits = await vault.search('gozcu kulesi');
        assert.ok(trHits.results.some(r => r.bookId === 'b1'));
    }

    // Missing QMD yields 503; injected QMD supports hybrid toggle and search.
    const noQmd = createVault({ store, folder: dir, loadQmd: async () => null });
    t.after(() => noQmd.close());
    await assert.rejects(noQmd.setHybrid(true), err => err.status === 503 && err.key === 'server.noQmd');

    const withQmd = createVault({
        store, folder: dir,
        loadQmd: async () => ({
            createStore: async () => ({
                addCollection: async () => {},
                update: async () => ({ needsEmbedding: false }),
                search: async () => [{ displayPath: '_index.md', title: 'Index', score: 0.9, bestChunk: 'Sanal Bellek özeti' }],
                removeCollection: async () => true,
                close: async () => {}
            })
        })
    });
    t.after(() => withQmd.close());
    await withQmd.setHybrid(true);
    const hybridRes = await withQmd.search('bellek');
    assert.equal(hybridRes.engine, 'qmd-hybrid');
    assert.equal(hybridRes.results[0].path, '_index.md');
    await withQmd.setHybrid(false);

    // Controller handlers work cleanly.
    const controller = createVaultController();
    const req = { library: { vault: withQmd }, headers: { 'x-language': 'tr' } };
    const info = await controller.status(req);
    assert.equal(info.json.bookFiles, 2);
    const zipRes = await controller.exportZip(req);
    assert.equal(zipRes.type, 'application/zip');
    assert.ok(openZip(zipRes.bytes).has('_index.md'));
});

test('read-only MCP server enforces fiction spoiler filtering and JSON-RPC 2.0 contract', async t => {
    const { dir } = seedLibrary(t);
    const mcp = createMcpHandler({ dataDir: dir });

    const init = await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(init.result.serverInfo.name, 'ink-reader');
    assert.equal((await mcp.handleMessage({ jsonrpc: '2.0', id: 2, method: 'unknown' })).error.code, -32601);

    const listed = await mcp.callTool('list_books', {});
    assert.equal(listed.totalBooks, 2);
    assert.equal(listed.books.find(b => b.id === 'b1').hasWiki, true);

    // b1 is at page 5 (section 4): section 1 fact is visible, section 20 fact and hidden article are filtered out.
    const safeWiki = await mcp.callTool('get_book_wiki', { bookId: 'b1', spoilerFree: true });
    assert.equal(safeWiki.hiddenArticles, 1);
    assert.equal(safeWiki.hiddenParagraphs, 2);
    assert.equal(safeWiki.groups[0].articles[0].paragraphs.length, 1);

    // Spoiler protection off shows all facts and hidden articles.
    const fullWiki = await mcp.callTool('get_book_wiki', { bookId: 'b1', spoilerFree: false });
    assert.equal(fullWiki.hiddenArticles, 0);
    assert.equal(fullWiki.hiddenParagraphs, 0);

    // search_library does not leak unread fiction details.
    const searchSafe = await mcp.callTool('search_library', { query: 'yıkım', spoilerFree: true });
    assert.equal(searchSafe.count, 0);
    const searchNonfiction = await mcp.callTool('search_library', { query: 'sayfalama', spoilerFree: true });
    assert.ok(searchNonfiction.count >= 1);

    const resources = await mcp.listResources();
    assert.ok(resources.resources.some(r => r.uri === 'reader://library/index'));
    assert.ok(resources.resources.some(r => r.uri === 'reader://book/b1/wiki'));
    const wikiRes = await mcp.readResource('reader://book/b1/wiki');
    assert.match(wikiRes.contents[0].text, /Kuzey Kulesi/u);
});
