import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLibraryItems, filterBooks, groupSeries, latestReadingBook, mergeOrder, sortBooks, volumeOf } from '../reader-core/order.js';
import { KINDS, classifyKind } from '../reader-core/kinds.js';

const named = titles => titles.map((title, i) => ({ id: `b${i}`, title, added: i }));

test('volumes are read from titles', () => {
    for (const [title, name, volume] of [
        ['Harry Potter 2 - The Chamber of Secrets', 'Harry Potter', 2],
        ['Dune, Vol. 3', 'Dune', 3],
        ['Vakıf 2. Cilt', 'Vakıf', 2],
        ['One Piece #12', 'One Piece', 12]
    ]) assert.deepEqual(volumeOf(title), { name, volume });
    for (const title of [
        'Sapiens', '1984', 'Chapter 5 Processes', 'Chapter 5 - Processes',
        'Bölüm 2: Özet', 'Lecture 3 - Memory', 'Homo Deus: A Brief History'
    ]) assert.equal(volumeOf(title), null, title);
});

test('a series stands in the order of its volumes, its companion after them, other books last', () => {
    const groups = groupSeries(named(['Sapiens', 'Harry Potter 3 - C', 'Harry Potter and the Cursed Child', 'Harry Potter 1 - A', 'Dune 1']));
    assert.deepEqual(groups.map(({ name, books }) => [name, books.map(book => book.title)]), [
        ['Harry Potter', ['Harry Potter 1 - A', 'Harry Potter 3 - C', 'Harry Potter and the Cursed Child']],
        ['', ['Sapiens', 'Dune 1']]
    ]);
});

test('manual series group arbitrary books, respect ungrouping, and optionally preserve custom order', () => {
    const books = [
        { id: '1', title: 'Sapiens', series: 'Harari' },
        { id: '2', title: 'Homo Deus', series: 'Harari' },
        { id: '3', title: 'Harry Potter 1', series: '' },
        { id: '4', title: 'Harry Potter 2', series: null },
        { id: '5', title: 'Dune', series: null }
    ];
    assert.deepEqual(groupSeries(books).map(({ name, books: list }) => [name, list.map(b => b.id)]), [
        ['Harari', ['1', '2']],
        ['', ['3', '4', '5']]
    ]);
    const customOrder = [
        { id: 'b', title: 'Dune 2', series: 'Dune' },
        { id: 'a', title: 'Dune 1', series: 'Dune' }
    ];
    assert.deepEqual(groupSeries(customOrder, { preserveOrder: true })[0].books.map(b => b.id), ['b', 'a']);
    assert.deepEqual(groupSeries(customOrder, { preserveOrder: false })[0].books.map(b => b.id), ['a', 'b']);
});

test('buildLibraryItems places series folders inline alongside books and keeps dragged folder position', () => {
    const books = [
        { id: 'b1', title: 'Sapiens', place: 0, added: 1, read: 10 },
        { id: 'b2', title: 'Homo Deus', place: 1, added: 2, read: 20 },
        { id: 'hp1', title: 'Harry Potter 1 - Stone', place: 2, added: 3, read: 5 },
        { id: 'hp2', title: 'Harry Potter 2 - Chamber', place: 3, added: 4, read: 50 },
        { id: 'b3', title: 'Dune', place: 4, added: 5, read: 15 }
    ];
    // Custom order puts Harry Potter folder right after the 2nd book.
    const ownItems = buildLibraryItems(books, { sort: 'own' });
    assert.deepEqual(ownItems.map(i => i.type === 'series' ? `${i.name}(${i.books.length})` : i.book.title), [
        'Sapiens', 'Homo Deus', 'Harry Potter(2)', 'Dune'
    ]);
    // Recent order puts Harry Potter first because hp2 was read most recently (50).
    const recentItems = buildLibraryItems(books, { sort: 'recent' });
    assert.deepEqual(recentItems.map(i => i.type === 'series' ? i.name : i.book.title), [
        'Harry Potter', 'Homo Deus', 'Dune', 'Sapiens'
    ]);
    // Flat mode (list or search) expands every book individually.
    assert.equal(buildLibraryItems(books, { sort: 'own', flat: true }).length, 5);
});

test('moving books among those shown leaves the others where they are', () => {
    assert.deepEqual(mergeOrder(['a', 'b', 'c', 'd', 'e'], ['e', 'a', 'c']), ['e', 'b', 'a', 'd', 'c']);
});

test('books added since the order was made stand first', () => {
    assert.deepEqual(sortBooks([{ id: 'a', place: 0, added: 1 }, { id: 'b', place: null, added: 2 }, { id: 'c', place: null, added: 3 }], 'own').map(book => book.id), ['c', 'b', 'a']);
});

test('latestReadingBook picks the most recently read unfinished book', () => {
    assert.equal(latestReadingBook([]), null);
    assert.equal(latestReadingBook([
        { id: 'a', progress: 0, read: 100 },
        { id: 'b', progress: 100, read: 200 },
        { id: 'c', progress: 99.6, read: 300 }
    ]), null);
    assert.equal(latestReadingBook([
        { id: 'a', progress: 25, read: 100, added: 10 },
        { id: 'b', progress: 60, read: 200, added: 5 },
        { id: 'c', progress: 100, read: 500, added: 20 }
    ]).id, 'b');
    assert.equal(latestReadingBook([
        { id: 'b', progress: 10, read: 100 },
        { id: 'a', progress: 10, read: 100 }
    ]).id, 'a');
});

test('classifyKind recognizes notes, books, articles, epubs, and fallback', () => {
    assert.deepEqual(KINDS, ['book', 'notes', 'article', 'other']);
    assert.equal(classifyKind({ fileName: 'isletim_ders_notlari.pdf' }), 'notes');
    assert.equal(classifyKind({ title: 'Week 4 Lecture Slides' }), 'notes');
    assert.equal(classifyKind({ title: '3. Hafta' }), 'notes');
    assert.equal(classifyKind({ title: 'İşletim Sistemleri Ders Kitabı' }), 'book');
    assert.equal(classifyKind({ fileName: 'book.pdf', sample: 'Published 2024 ISBN 978-0-13-110362-7' }), 'book');
    assert.equal(classifyKind({ fileName: 'novel.epub', title: 'Untyped Story' }), 'book');
    assert.equal(classifyKind({ fileName: 'scan.pdf', headings: ['Bölüm 1 Giriş', 'Bölüm 2 Yöntem'] }), 'book');
    assert.equal(classifyKind({ title: 'A Research Paper on Caching' }), 'article');
    assert.equal(classifyKind({ fileName: 'paper.pdf', sample: 'Abstract: We study caches. DOI: 10.1145/123456.789' }), 'article');
    assert.equal(classifyKind({ fileName: 'bildiri.pdf', sample: 'Özet: Bu çalışma... Anahtar kelimeler: ağlar' }), 'article');
    assert.equal(classifyKind({ fileName: 'processes.pdf', title: 'Chapter 5 Processes' }), 'other');
});

test('filterBooks filters by toRead, kind, shelf, and folded multi-word query', () => {
    const books = [
        { id: '1', title: 'Yağmur', source_name: 'yagmur_kitap.pdf', kind: 'book', shelf: 'Roman', to_read: 1 },
        { id: '2', title: 'Chapter 5 Processes', source_name: 'processes.pdf', kind: 'notes', shelf: null, to_read: 0 },
        { id: '3', title: 'Untitled', source_name: 'raw.pdf', kind: null, shelf: 'Roman', to_read: 1 }
    ];
    assert.deepEqual(filterBooks(books, { query: 'yagmur kitap' }).shown.map(b => b.id), ['1']);
    assert.deepEqual(filterBooks(books, { toRead: true }).shown.map(b => b.id), ['1', '3']);
    assert.deepEqual(filterBooks(books, { kind: '' }).shown.map(b => b.id), ['3']);
    assert.deepEqual(filterBooks(books, { shelf: '' }).shown.map(b => b.id), ['2']);
    assert.deepEqual(filterBooks(books, { shelf: 'Roman', kind: 'book' }).shown.map(b => b.id), ['1']);
});
