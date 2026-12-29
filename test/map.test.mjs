// Comprehensive tests for the Library Map (Atlas): legacy import, single-read build pipeline, classification privacy,
// edition alignment, sandboxed visual generation, version snapshots, reader-core logic, and layout performance.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fauxAssistantMessage } from '@earendil-works/pi-ai';
import { openStore } from '../server/models/store.mjs';
import { openMap } from '../server/models/map.mjs';
import { importMap } from '../server/services/import/map.mjs';
import { classifyBatch } from '../ai/map/classify.mjs';
import { alignEditions, findPassages } from '../ai/map/editions.mjs';
import { synthesizeMap } from '../ai/map/synthesize.mjs';
import { enforceVisualSandbox, generateVisualMap } from '../ai/map/visual.mjs';
import { filterMapForSpoilers, seriesProgress } from '../reader-core/map/filter.js';
import { buildMapEntries, buildStoryArcLanes, computeContextMaps, sliceGraphToMap } from '../reader-core/map/graph.js';
import { byBook, endOf, explained, linksOf, othersBetween } from '../reader-core/map/links.js';
import { constellationLayout, editionLayout, expandedNeighborhood, flowLayout } from '../reader-core/map/layout.js';
import { searchEntries } from '../reader-core/map/search.js';
import { bookTies, strongestFirst, strongestTies } from '../reader-core/map/ties.js';
import { fauxAccounts, makeEpub, startServer } from './helpers.mjs';

function makeTempStore(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-map-'));
    const store = openStore(dir);
    t.after(() => { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    return { dir, store };
}

test('importMap copies legacy map, exact counts, 2 untouched versions, kinds, and cached notes', t => {
    const { store } = makeTempStore(t);
    store.addBook({ id: 'b1', title: 'Dune', format: 'epub', file: 'b1.epub' });
    store.addBook({ id: 'b2', title: 'Dune Messiah', format: 'epub', file: 'b2.epub' });
    store.addBook({ id: 'b3', title: 'Dune Copy', format: 'epub', file: 'b3.epub' });
    const w1 = Number(store.db.prepare("INSERT INTO wikis (book, current, kind, language, created) VALUES ('b1', 1, 'fiction', 'Türkçe', 100)").run().lastInsertRowid);
    store.db.prepare("INSERT INTO wiki_articles (wiki, place, topic, title) VALUES (?, 0, 'People', 'Paul')").run(w1);

    const old = new DatabaseSync(':memory:');
    old.exec(`
        CREATE TABLE library_maps (uid TEXT PRIMARY KEY, state TEXT NOT NULL, graph TEXT);
        CREATE TABLE library_map_versions (uid TEXT NOT NULL, id TEXT NOT NULL, created INTEGER NOT NULL, meta TEXT NOT NULL, graph TEXT NOT NULL, PRIMARY KEY (uid, id));
        CREATE TABLE library_notes (uid TEXT NOT NULL, book_id TEXT NOT NULL, digest TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (uid, book_id, digest));
    `);
    const graph = {
        groups: [{ title: 'Sci-Fi', books: [0, 1, 2] }],
        maps: [{ title: 'Arrakis', books: [0, 1] }],
        series: [{ name: 'Dune Saga', books: [{ book: 0, bookId: 'b1', order: 1 }, { book: 1, bookId: 'b2', order: 2 }] }],
        themes: [{ title: 'Power', summary: 'Cost of rule.', refs: [{ book: 0, note: 0 }, { book: 1, note: 0 }], books: [0, 1] }],
        topicIndex: [{ title: 'Philosophy', isGeneral: true, books: ['b1'], items: [{ title: 'Prescience', bookId: 'b1', source: 'C1', wikiArticle: 'Paul' }] }],
        links: [{ from: { book: 0, note: 0 }, to: { book: 1, note: 0 }, relation: 'continues', why: 'Carries forward.' }],
        editionPairs: [{ books: ['b1', 'b2'], sameWork: false }],
        language: 'Türkçe', created: 1000,
        documents: [
            { id: 'b1', title: 'Dune', kind: 'fiction', language: 'Türkçe', notes: [{ title: 'Spice', text: 'Essential drug.', quote: 'Spice flows.', source: 'C1', kind: 'resource', wikiArticle: 'Paul', pos: { section: 0, sectionChar: 5 } }, { title: 'Water', text: 'Scarce.', quote: 'Every drop.', source: 'C2', pos: { section: 1 } }], links: [{ from: 0, to: 1, relation: 'shapes', why: 'Desert ecology.' }], themes: [{ title: 'Survival', summary: 'Arrakis.', source: 'C1', quote: 'Spice flows.', pos: { section: 0 } }] },
            { id: 'b2', title: 'Dune Messiah', kind: 'fiction', language: 'Türkçe', notes: [{ title: 'Throne', text: 'Burden.', quote: 'Heavy crown.', source: 'C1', pos: { section: 0 } }], links: [], themes: [] },
            { id: 'b3', title: 'Dune Copy', kind: 'fiction', duplicateOf: 'b1', language: 'Türkçe', notes: [{ title: 'Spice', text: 'Essential drug.', quote: 'Spice flows.', source: 'C1' }], links: [], themes: [] }
        ]
    };
    const v1Graph = JSON.stringify({ ...graph, created: 900, note: 'older-raw-snapshot' });
    const v2Graph = JSON.stringify(graph);
    old.prepare('INSERT INTO library_maps VALUES (?, ?, ?)').run('u1', JSON.stringify({ status: 'ready', language: 'Türkçe', calls: 7 }), v2Graph);
    old.prepare('INSERT INTO library_map_versions VALUES (?, ?, ?, ?, ?)').run('u1', '900-aaa', 900, JSON.stringify({ bookCount: 3, conceptCount: 3, linkCount: 1 }), v1Graph);
    old.prepare('INSERT INTO library_map_versions VALUES (?, ?, ?, ?, ?)').run('u1', '1000-bbb', 1000, JSON.stringify({ bookCount: 3, conceptCount: 3, linkCount: 1 }), v2Graph);
    old.prepare('INSERT INTO library_notes VALUES (?, ?, ?, ?)').run('u1', 'b1', 'kind-1', JSON.stringify('fiction'));
    old.prepare('INSERT INTO library_notes VALUES (?, ?, ?, ?)').run('u1', 'b2', 'kind-2', JSON.stringify('nonfiction'));
    old.prepare('INSERT INTO library_notes VALUES (?, ?, ?, ?)').run('u1', 'b1', 'chunk-1', JSON.stringify({ data: { notes: [{ title: 'Spice' }] }, _meta: { reviewedBy: 'gemini:flash' } }));

    const counts = importMap(old, store);
    assert.deepEqual([counts.books, counts.concepts, counts.localLinks, counts.links, counts.themes, counts.topics, counts.versions, counts.kinds, counts.cached], [3, 3, 1, 1, 1, 1, 2, 2, 1]);

    const map = openMap(store);
    // Version snapshots must be stored verbatim without modification.
    assert.equal(store.db.prepare('SELECT graph FROM map_versions WHERE id = ?').get('900-aaa').graph, v1Graph);
    assert.equal(store.db.prepare('SELECT graph FROM map_versions WHERE id = ?').get('1000-bbb').graph, v2Graph);
    // Duplicate book notes must not be stored twice.
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM book_notes').get().n, 3);
    // Link and article IDs are wired through normalized SQL tables.
    const loaded = map.loadGraph();
    assert.equal(loaded.documents.length, 3);
    assert.equal(loaded.links.length, 1);
    assert.equal(loaded.themes.length, 1);
    assert.equal(loaded.topicIndex[0].items[0].wikiRef.articleTitle, 'Paul');
    old.close();
});

test('single-read pipeline queues read before map, persists flat SQL rows, handles noop, versions, and finished marks', async t => {
    const { accounts, model } = await fauxAccounts(t);
    const { call, store } = await startServer(t, { accounts });
    const writer = { provider: model.provider.id, model: 'm' };

    const epub1 = makeEpub({ title: 'Tower 1 - Dawn', chapters: 1, paragraphs: 3 });
    const epub2 = makeEpub({ title: 'Tower 2 - Dusk', chapters: 1, paragraphs: 3 });
    const b1 = (await call('POST', '/books?name=t1.epub', epub1)).json;
    const b2 = (await call('POST', '/books?name=t2.epub', epub2)).json;
    const b3 = (await call('POST', '/books?name=t1copy.epub', epub1)).json; // duplicate file

    const say = text => () => fauxAssistantMessage(text);
    const read1 = '@kind fiction\n@map\n@note Key | object\nOpens the brass door. [2]\n@theme Duty\nKeepers stand watch. [2]\n@wiki\n@topic Things\n@entry Brass Key\nIt opens the door. [2]\n@end';
    const read2 = '@kind fiction\n@map\n@note Lock | object\nWaits for the brass key. [2]\n@theme Duty\nThe gate finally opens. [2]\n@wiki\n@topic Things\n@entry Tower Gate\nIt stays shut. [2]\n@end';
    const synth = '@group Towers | B0; B1; B2\n@map Tower Saga | B0; B1\n@link B0N0 | B1N0 | unlocks\nThe key from the first book fits the lock in the second.\n@theme Watch | B0N0; B1N0\nResponsibility passes across volumes.\n@end';
    model.setResponses([say(read1), say(read2), say(synth)]);

    // Switching model before any map job runs must refuse with 409.
    assert.equal((await call('PUT', '/map/model', writer)).status, 409);

    const started = await call('POST', '/map', { ...writer, language: 'English', scopes: [{ id: b1.id, kind: 'fiction' }, { id: b2.id, kind: 'fiction' }, { id: b3.id, kind: 'fiction' }] });
    assert.equal(started.status, 202);
    assert.equal(started.json.queuedReads, 2, 'duplicate copy must not be queued for reading');

    for (;;) {
        const { json } = await call('GET', '/wiki-work');
        if (json.every(j => !['waiting', 'working'].includes(j.state))) {
            const failed = json.find(j => j.state === 'failed');
            assert.equal(failed, undefined, failed?.error);
            break;
        }
        await new Promise(r => setTimeout(r, 25));
    }

    const status = (await call('GET', '/map')).json;
    assert.equal(status.state.status, 'ready');
    assert.equal(status.graph.documents.length, 3);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM map_books').get().n, 3);
    assert.ok(store.db.prepare('SELECT count(*) AS n FROM map_links').get().n >= 2); // B0-B1 + duplicate link
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM map_versions').get().n, 1);

    // Re-running without any changes must NOT queue new book readings and must reuse unchanged graph.
    const rerun = await call('POST', '/map', { ...writer, language: 'English' });
    assert.equal(rerun.status, 202);
    assert.equal(rerun.json.queuedReads, 0);
    for (;;) {
        const { json } = await call('GET', '/wiki-work');
        if (json.every(j => !['waiting', 'working'].includes(j.state))) break;
        await new Promise(r => setTimeout(r, 25));
    }
    assert.equal((await call('GET', '/map')).json.graph.updateStats.mode, 'noop');

    // Reading mark persists for spoiler bar.
    const fin = (await call('PUT', `/map/books/${b1.id}/finished`, { finished: true })).json;
    assert.ok(fin.finishedAt > 0);
    assert.equal((await call('GET', '/map/versions/bad!id')).status, 400);

    // Deleting current version restores or clears cleanly.
    const vers = (await call('GET', '/map/versions')).json.versions;
    assert.equal(vers.length, 1);
    await call('DELETE', `/map/versions/${vers[0].id}`);
    assert.equal((await call('GET', '/map')).json.graph, null);
});

test('classifyBatch enforces privacy filtering before web search and rejects broken catalog replies', async () => {
    const queried = [];
    const books = [
        { id: '1', title: 'Clean Book Title', source_name: 'a.epub' },
        { id: '2', title: 'private@email.com notes', source_name: 'b.epub' },
        { id: '3', title: 'secret api_key=123456', source_name: 'c.epub' }
    ];
    let stage = 0;
    const kinds = await classifyBatch(books, {
        texts: { lines: async () => [] },
        web: true,
        searchWeb: async q => { queried.push(q); return { results: [{ title: 'Novel', snippet: 'A fantasy novel' }] }; },
        run: async () => {
            stage += 1;
            if (stage === 1) return '@kind B0 | unknown\n@kind B1 | unknown\n@kind B2 | unknown\n@end';
            return '@kind B0 | fiction\n@end';
        }
    });
    assert.deepEqual(queried, ['Clean Book Title']);
    assert.deepEqual(kinds, ['fiction', 'unknown', 'unknown']);

    await assert.rejects(
        () => classifyBatch([books[0]], { texts: { lines: async () => [] }, web: false, run: async () => 'nonsense' }),
        err => err.key === 'server.noKinds'
    );
});

test('alignEditions handles empty inventory, follow-up non-match, and counterpart passage discovery', async () => {
    const docs = [
        { id: 'a', title: 'Republic EN', notes: [{ title: 'Cave', text: 'Shadows on wall', quote: 'chained inside a cave', source: 'C1' }], wikiEntries: [] },
        { id: 'b', title: 'Devlet TR', notes: [], wikiEntries: [] }
    ];
    const graph = { mode: 'full', editionPairs: [['B0', 'B1']], links: [] };
    await alignEditions({ documents: docs, graph, previous: [], run: async () => '@same false\n@end' });
    assert.equal(graph.editionPairs.length, 1, 'empty-inventory pair must still be cached');

    docs[1].notes.push({ title: 'Socrates', text: 'Dialogues', quote: 'Socrates spoke', source: 'C1' });
    const hits = findPassages([{ id: 'C1', text: 'In the cave they saw shadows and heard echoes across the wall.', folded: 'in the cave they saw shadows and heard echoes across the wall.' }], ['cave', 'shadows']);
    assert.equal(hits.length, 1);

    let callNum = 0;
    const g2 = { mode: 'full', editionPairs: [['B0', 'B1']], links: [] };
    await alignEditions({
        documents: docs, graph: g2, language: 'English',
        loadSources: async doc => doc.id === 'b' ? [{ id: 'C1', text: 'They were chained inside a deep cave watching shadows on the wall.' }] : [],
        run: async () => {
            callNum += 1;
            if (callNum === 1) return '@same true\n@unmatched A0; B0\n@end';
            if (callNum === 2) return '@search A0 | cave; shadows\n@end';
            if (callNum === 3) return '@note A0 | Mağara | C1 | chained inside a deep cave | Same cave allegory\nShadows represent illusion.\n@end';
            return '@end';
        }
    });
    assert.equal(g2.editionPairs[0].sameWork, true);
    assert.equal(g2.links.some(l => l.editionMatch && l.relation === 'Counterpart in the same work'), true);
});

test('ties between volumes that the first look gives are judged by the series step, links before threads', async () => {
    const note = (title, section) => ({ title, text: `${title} is seen.`, quote: title, pos: { section, sectionChar: 0 } });
    const documents = ['Saga 1', 'Saga 2', 'Atlas'].map((title, i) => ({ id: `b${i}`, title, kind: 'fiction', wikiEntries: [], themes: [], notes: [note(`Lamp ${i}`, 0), note(`Door ${i}`, 1)] }));
    const answers = {
        synthesis: '@group All | B0; B1; B2\n@series Saga | B0:1; B1:2\n@link B0N0 | B1N0 | returns\nThe lamp is back.\n@link B0N1 | B2N1 | drawn\nThe door is on the map.\n@theme Light | B0N0; B1N0\nIt stays.\n@end',
        'series-Saga-1': '@link B0N0 | B1N1 | the lamp | lights the way\nThe lamp shows the door.\n@link B0N1 | B1N1 | the door | opened\nThe door opens.\n@thread Doors | B0N1; B1N1\nThey open.\n@thread T0 | B1N1\nIt still burns.\n@end',
        'series-more-Saga-1': '@end'
    };
    const asked = {}, run = async ({ prompt }, { label }) => { asked[label] = prompt; return answers[label]; };
    const graph = await synthesizeMap({ documents, language: 'English', langCode: 'en', run });

    assert.deepEqual(Object.keys(asked), Object.keys(answers));
    assert.match(asked['series-Saga-1'], /^NOTICED PAIRS: B0N0-B1N0$/mu, 'what the first look found between the volumes is asked about, not lost');
    assert.match(asked['series-Saga-1'], /^KNOWN PAIRS: none$/mu);
    assert.deepEqual(graph.links.map(({ from, to, relation }) => [from.book, from.note, to.book, to.note, relation]), [[0, 1, 2, 1, 'drawn'], [0, 0, 1, 1, 'lights the way'], [0, 1, 1, 1, 'opened']], 'the series step alone decides them');
    assert.deepEqual(graph.themes.map(({ title, refs }) => [title, refs.length]), [['Light', 3], ['Doors', 2]]);
    assert.ok(!('noticed' in graph));
    for (const id of asked['series-Saga-1'].match(/\bB\d+[A-Z]\d+\b/gu)) assert.match(id, /[NW]/u, 'only ids that passages have');
});

test('enforceVisualSandbox strips external CSP outside scripts and generateVisualMap filters spoilers', async () => {
    const raw = '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><script>const x = "<meta http-equiv=\\"Content-Security-Policy\\">";</script></head><body><svg width="10" height="10"></svg></body></html>';
    const safe = enforceVisualSandbox(raw, 'Demo', 'tr');
    assert.doesNotMatch(safe, /default-src \*/u);
    assert.match(safe, /default-src 'none'/u);
    assert.match(safe, /const x = "<meta/u, 'script body stays intact');
    assert.match(safe, /reader-visual-error/u);

    let promptSeen = '';
    const graph = {
        language: 'English',
        documents: [{ id: 'b1', title: 'Book', kind: 'fiction', notes: [{ title: 'Early', text: 'ok', quote: 'q', source: 'P1', pos: { pdf: true, page: 1 } }, { title: 'SpoilerTwist', text: 'secret', quote: 'q', source: 'P50', pos: { pdf: true, page: 50 } }] }],
        links: []
    };
    const out = await generateVisualMap({
        graph, bookIds: ['b1'], cutoffs: { b1: { pdf: true, unread: false, targetPage: 10, totalPages: 60 } }, langCode: 'en',
        run: async ({ prompt }) => { promptSeen = prompt; return '@title Safe\n@html\n<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="20"/></svg>'; }
    });
    assert.equal(out.title, 'Safe');
    assert.match(promptSeen, /Early/u);
    assert.doesNotMatch(promptSeen, /SpoilerTwist/u);
});

test('reader-core search, ties, context maps, spoiler filter, neighborhood, and edition layout', () => {
    const graph = {
        groups: [{ title: 'G1', books: [0, 1] }, { title: 'G2', books: [2] }],
        maps: [{ title: 'Saga', books: [0] }, { title: 'Saga 2', books: [1] }],
        series: [{ name: 'Saga', books: [{ book: 0, bookId: 'b1', order: 1 }, { book: 1, bookId: 'b2', order: 2 }] }],
        documents: [
            { id: 'b1', title: 'Saga 1 - Start', kind: 'fiction', pdf: true, total: 100, notes: [{ title: 'Alpha', text: 'hero arrives', quote: 'q', source: 'P5' }, { title: 'Secret', text: 'ending', quote: 'q', source: 'P90' }], links: [{ from: 0, to: 1, relation: 'leads', why: 'local' }] },
            { id: 'b2', title: 'Saga 2 - Next', kind: 'fiction', pdf: true, total: 100, notes: [{ title: 'Alpha', text: 'hero returns', quote: 'q', source: 'P10' }], links: [] },
            { id: 'b3', title: 'Physics', kind: 'nonfiction', pdf: true, total: 100, notes: [{ title: 'Entropy', text: 'disorder', quote: 'q', source: 'P80' }], links: [] }
        ],
        links: [{ from: { book: 0, note: 0 }, to: { book: 1, note: 0 }, relation: 'returns', why: 'Continues B0N0.' }],
        themes: [{ title: 'Spoiling Ending', summary: 'All ends.', refs: [{ book: 0, note: 0 }, { book: 0, note: 1 }], books: [0] }],
        editionPairs: []
    };

    const filtered = filterMapForSpoilers(graph, { b1: { pdf: true, unread: false, targetPage: 20, totalPages: 100 }, b2: { pdf: true, unread: true, targetPage: 0, totalPages: 100 } });
    assert.equal(filtered.hiddenNotes, 2);
    assert.equal(filtered.graph.documents[2].notes.length, 1, 'nonfiction is exempt from spoilers');

    const ctxMaps = computeContextMaps(graph);
    assert.ok(ctxMaps.some(m => m.bookIndices.includes(0) && m.bookIndices.includes(1)), 'series volumes remain in one context map');
    const sliced = sliceGraphToMap(graph, ctxMaps[0]);
    assert.ok(sliced.links[0].from.origBook === 0 || sliced.links.length === 1);

    const built = buildMapEntries({ ...graph, includeEntries: true });
    const search = searchEntries(built.entries, 'Saga 1');
    assert.equal(search[0].entry.kind, 'book', 'book title does not leak into its notes');
    assert.ok(bookTies(built.entries).size >= 1);
    assert.ok(strongestTies(bookTies(built.entries), built.entries.filter(e => e.kind === 'book')).length >= 1);
    assert.ok(strongestFirst(built.entries[0], [...built.entries[0].links.keys()].map(i => built.entries[i]), { ties: bookTies(built.entries), edgeMeta: built.edgeMeta, isBridge: () => false }).length >= 1);
    assert.ok(expandedNeighborhood(built.entries[0], built.entries, { includeLocalNotes: false }).length >= 1);
    assert.ok(buildStoryArcLanes({ entries: built.entries, links: graph.links, themes: graph.themes, resolveNodeId: built.resolveNodeId }).columns.length === 3);

    const edNodes = [
        { id: 0, kind: 'book', editions: new Set([1]), links: new Map() },
        { id: 1, kind: 'book', editions: new Set([0]), links: new Map() },
        { id: 2, kind: 'note', ownerBookIds: new Set([0]), links: new Map([[3, 'edition']]) },
        { id: 3, kind: 'note', ownerBookIds: new Set([1]), links: new Map([[2, 'edition']]) }
    ];
    assert.equal(editionLayout(edNodes, 800).matches, 1);
    assert.equal(seriesProgress([{ progress: 100, finishedAt: 10 }, { progress: 40, read: 20 }]).index, 1);
});

test('the ties of a node keep every relation, place and reason, also where one pair of nodes has several', () => {
    const note = (title, text, section, more = {}) => ({ title, text, quote: 'q', pos: { section, sectionChar: 0 }, ...more });
    const graph = {
        groups: [{ title: 'Saga', books: [0, 1] }], maps: [], series: [], editionPairs: [], themes: [],
        documents: [
            { id: 'b1', title: 'Saga 1', notes: [note('Lamp', 'It burns.', 4), note('Door', 'It opens.', 1), note('Rain', 'It falls.', 2)], links: [{ from: 0, to: 2, relation: 'drowned by', why: 'The rain puts it out.' }, { from: 1, to: 0, relation: 'lit by', why: 'It stands beside B0N1.' }] },
            { id: 'b2', title: 'Saga 2', notes: [note('Old lamp', 'It is found.', 6, { articleId: 9 }), note('Rain', 'It is back.', 0)], links: [] }
        ],
        links: [
            { from: { book: 0, note: 0 }, to: { book: 1, note: 0 }, relation: 'found again', why: 'B0N0 is B1N0.' },
            { from: { book: 1, note: 0 }, to: { book: 0, note: 0 }, relation: 'explained', why: 'Its owner is named.' },
            { from: { book: 1, note: 1 }, to: { book: 0, note: 1 }, relation: 'closes', why: 'The wind.' }
        ],
        wikiEntries: [{ id: 9, bookId: 'b2', bookIds: ['b2'], title: 'The Lamp', excerpt: 'An [[old lamp|lamp]].', articleIndex: 0, pos: { section: 3 } }]
    };
    const map = buildMapEntries({ ...graph, includeEntries: true }), node = (book, i) => map.entries[map.resolveNodeId({ book, note: i })];
    const said = rows => rows.map(({ own, end, relation, why }) => [own?.title, end.title, end.place, relation, explained(why, graph)]);

    const lamp = linksOf(node(0, 0), graph, map);
    assert.deepEqual(said(lamp.across), [['Lamp', 'Old lamp', 'Bölüm 7', 'found again', '“Lamp” is “Old lamp”.'], ['Lamp', 'Old lamp', 'Bölüm 7', 'explained', 'Its owner is named.']]);
    assert.deepEqual(said(lamp.local), [['Lamp', 'Door', 'Bölüm 2', 'lit by', 'It stands beside “Door”.'], ['Lamp', 'Rain', 'Bölüm 3', 'drowned by', 'The rain puts it out.']]);
    assert.equal(lamp.across[0].end.article, 'The Lamp', 'the page the note belongs to, under its own name');
    assert.deepEqual(said(linksOf(node(0, 2), graph, map).across), [[undefined, 'Rain', 'Bölüm 1', 'Ortak kavram', 'It is back.']], 'a shared concept says what the other book says');

    const book = linksOf(map.entries[0], graph, map).across;
    assert.deepEqual(book.map(({ own, end, relation }) => [own.title, end.title, relation]), [['Lamp', 'Old lamp', 'found again'], ['Lamp', 'Old lamp', 'explained'], ['Door', 'Rain', 'closes']]);
    assert.deepEqual(byBook(book).map(({ doc, rows }) => [doc.title, rows.length]), [['Saga 2', 3]]);
    assert.deepEqual(othersBetween(graph.links[0], graph).map(({ relation }) => relation), ['explained', 'closes']);

    const books = buildMapEntries({ ...graph, includeEntries: false });
    assert.deepEqual([endOf(graph.links[0].to, graph, books)].map(({ node: own, title }) => [own.kind, title]), [['book', 'Old lamp']], 'while the concepts are hidden the book stands for them');
});

test('layout computation stays responsive for 300 books and 900 nodes', () => {
    const nodes = Array.from({ length: 900 }, (_, i) => ({
        id: i, kind: i < 300 ? 'book' : 'note', category: i % 8, order: i < 10 ? i + 1 : undefined,
        seriesName: i < 10 ? 'Series' : undefined, links: new Map(), relatedBookIds: new Set([i % 300])
    }));
    for (let i = 0; i < 900; i += 1) {
        const target = i < 300 ? (i + 1) % 300 : i % 300;
        nodes[i].links.set(target, i < 300 ? 'out' : 'in');
        nodes[target].links.set(i, i < 300 ? 'in' : 'out');
    }
    const t0 = performance.now();
    const c = constellationLayout(nodes, 1280, 720, true, 0);
    const constellationMs = performance.now() - t0;

    const t1 = performance.now();
    const f = flowLayout(nodes, 1280, 720);
    const flowMs = performance.now() - t1;

    assert.equal(c.positions.size, 900);
    assert.equal(f.positions.size, 900);
    console.log(`[map-bench] 300 books / 900 nodes: constellation=${constellationMs.toFixed(1)}ms, flow=${flowMs.toFixed(1)}ms`);
    assert.ok(constellationMs < 500, `constellation took ${constellationMs.toFixed(1)}ms`);
});

test('queued map job records quota failure from preceding read', async t => {
    const { accounts, model } = await fauxAccounts(t);
    const { call, store } = await startServer(t, { accounts });
    const writer = { provider: model.provider.id, model: 'm' };
    const book = (await call('POST', '/books?name=q.epub', makeEpub({ title: 'Quota Book', chapters: 1, paragraphs: 2 }))).json;

    model.setResponses([() => { throw new Error('quota exceeded 429'); }]);
    const started = await call('POST', '/map', { ...writer, language: 'English', scopes: [{ id: book.id, kind: 'fiction' }] });
    assert.equal(started.status, 202);
    assert.equal(started.json.queuedReads, 1);

    for (;;) {
        const { json } = await call('GET', '/wiki-work');
        if (json.every(j => !['waiting', 'working'].includes(j.state))) break;
        await new Promise(r => setTimeout(r, 25));
    }
    const status = (await call('GET', '/map')).json;
    assert.equal(status.state.status, 'failed');
    assert.equal(status.state.limited, true);
    assert.equal(store.db.prepare('SELECT status FROM map_state WHERE id = 1').get().status, 'failed');
});

test('stopping a queued map job while read runs marks map state paused', async t => {
    const { accounts, model } = await fauxAccounts(t);
    const { call, store } = await startServer(t, { accounts });
    const writer = { provider: model.provider.id, model: 'm' };
    const book = (await call('POST', '/books?name=s.epub', makeEpub({ title: 'Stop Book', chapters: 1, paragraphs: 2 }))).json;

    model.setResponses([async () => { await new Promise(r => setTimeout(r, 200)); return '@end'; }]);
    const started = await call('POST', '/map', { ...writer, language: 'English', scopes: [{ id: book.id, kind: 'fiction' }] });
    assert.equal(started.status, 202);
    assert.equal((await call('DELETE', '/map/run')).status, 200);
    assert.equal(store.db.prepare('SELECT status FROM map_state WHERE id = 1').get().status, 'paused');
    for (;;) {
        const { json } = await call('GET', '/wiki-work');
        if (json.every(j => !['waiting', 'working'].includes(j.state))) break;
        await new Promise(r => setTimeout(r, 25));
    }
    assert.equal((await call('GET', '/map')).json.state.status, 'paused');
});

test('selective scopes read and map only chosen books, expose series, support full re-classification, and report live read progress', async t => {
    const { accounts, model } = await fauxAccounts(t);
    const { call } = await startServer(t, { accounts });
    const writer = { provider: model.provider.id, model: 'm' };

    const b1 = (await call('POST', '/books?name=rz1.epub', makeEpub({ title: 'Re:ZERO Vol. 1', chapters: 1, paragraphs: 3 }))).json;
    const b2 = (await call('POST', '/books?name=rz2.epub', makeEpub({ title: 'Re:ZERO Vol. 2', chapters: 1, paragraphs: 3 }))).json;
    const b3 = (await call('POST', '/books?name=test.epub', makeEpub({ title: 'Test Unselected PDF', chapters: 1, paragraphs: 3 }))).json;
    await call('PATCH', '/series', { series: 'Re:ZERO', ids: [b1.id, b2.id] });

    // /api/map exposes series metadata for grouping in MapSettings
    const initial = (await call('GET', '/map')).json;
    assert.equal(initial.books.find(b => b.id === b1.id).series, 'Re:ZERO');
    assert.equal(initial.books.find(b => b.id === b3.id).series, null);

    // Step 1: classify all books, then re-classify all books with `all: true`
    const say = text => () => fauxAssistantMessage(text);
    model.setResponses([
        say('@kind B0 | nonfiction\n@kind B1 | nonfiction\n@kind B2 | nonfiction\n@end'),
        say('@kind B0 | fiction\n@kind B1 | fiction\n@kind B2 | fiction\n@end')
    ]);
    const c1 = await call('POST', '/map/classify', { ...writer, web: false });
    assert.equal(c1.status, 200);
    assert.equal(c1.json.kinds.find(k => k.id === b3.id).kind, 'nonfiction');
    const c2 = await call('POST', '/map/classify', { ...writer, web: false, all: true });
    assert.equal(c2.status, 200);
    assert.equal(c2.json.kinds.find(k => k.id === b3.id).kind, 'fiction');

    // Empty selection is refused
    assert.equal((await call('POST', '/map', { ...writer, language: 'English', scopes: [] })).status, 400);

    // Step 2a: map ONLY b1 (unselected b2 and b3 must NOT be read or mapped)
    const read1 = '@kind fiction\n@map\n@note Return | concept\nTime resets on death. [2]\n@wiki\n@topic World\n@entry Return by Death\nSubaru resets. [2]\n@end';
    const synth1 = '@group Isekai | B0\n@map Re:ZERO | B0\n@end';
    model.setResponses([say(read1), say(synth1)]);
    const s1 = await call('POST', '/map', { ...writer, language: 'English', scopes: [{ id: b1.id, kind: 'fiction' }] });
    assert.equal(s1.status, 202);
    assert.equal(s1.json.queuedReads, 1);
    for (;;) {
        const { json } = await call('GET', '/wiki-work');
        if (json.every(j => !['waiting', 'working'].includes(j.state))) break;
        await new Promise(r => setTimeout(r, 20));
    }
    const after1 = (await call('GET', '/map')).json;
    assert.deepEqual(after1.graph.documents.map(d => d.id), [b1.id]);

    // Step 2b: add b2 while keeping b1 (still skipping b3) — only b2 is read, and live progress shows 1/2 already completed while reading b2!
    const read2 = '@kind fiction\n@map\n@note Mansion | place\nRoswaal estate. [2]\n@wiki\n@topic Places\n@entry Roswaal Mansion\nA grand manor. [2]\n@end';
    const synth2 = '@group Isekai | B0; B1\n@map Re:ZERO | B0; B1\n@link B0N0 | B1N0 | continues\nLoops repeat at the mansion.\n@end';
    let releaseRead2;
    const holdRead2 = new Promise(resolve => { releaseRead2 = resolve; });
    model.setResponses([async () => { await holdRead2; return fauxAssistantMessage(read2); }, say(synth2)]);
    const s2 = await call('POST', '/map', { ...writer, language: 'English', scopes: [{ id: b1.id, kind: 'fiction' }, { id: b2.id, kind: 'fiction' }] });
    assert.equal(s2.status, 202);
    assert.equal(s2.json.queuedReads, 1, 'already-mapped book b1 must not be re-read');
    const mid = (await call('GET', '/map')).json;
    assert.equal(mid.state.progress.completed, 1, 'already-read book must count toward completed while reading next book');
    assert.equal(mid.state.progress.total, 2);
    assert.match(mid.state.progress.stage, /Re:ZERO Vol\. 2/u);
    releaseRead2();
    for (;;) {
        const { json } = await call('GET', '/wiki-work');
        if (json.every(j => !['waiting', 'working'].includes(j.state))) break;
        await new Promise(r => setTimeout(r, 20));
    }
    const after2 = (await call('GET', '/map')).json;
    assert.deepEqual(after2.graph.documents.map(d => d.id).sort(), [b1.id, b2.id].sort());
});
