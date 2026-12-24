// Tests for zip-bomb guards, EPUB extras, HTML/HTMLZ/ZIP normalization, clean copy helpers and format routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { openZip, safeZipPath } from '../server/services/zip.mjs';
import { readEpub } from '../server/services/epub.mjs';
import { readHtmlBook } from '../server/services/html-book.mjs';
import { cleanCopiedText, latexOf, stripCodeLineNumbers, stripSoftHyphens } from '../reader-core/copy.js';
import { startServer } from './helpers.mjs';

/** Minimal ZIP builder supporting stored/deflated entries and optional fake uncompressed size. */
function makeZip(entries) {
    const locals = [], centrals = [];
    let offset = 0;
    for (const { name, data, deflate = false, fakeFull, fakeSize } of entries) {
        const nameBytes = Buffer.from(name, 'utf8');
        const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
        const body = deflate ? zlib.deflateRawSync(raw) : raw;
        const full = fakeFull ?? raw.length;
        const size = fakeSize ?? body.length;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(deflate ? 8 : 0, 8);
        local.writeUInt32LE(size, 18);
        local.writeUInt32LE(full, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        locals.push(local, nameBytes, body);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(deflate ? 8 : 0, 10);
        central.writeUInt32LE(size, 20);
        central.writeUInt32LE(full, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBytes);
        offset += local.length + nameBytes.length + body.length;
    }
    const centralBuffer = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralBuffer.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, centralBuffer, eocd]);
}

test('zip guards reject traversal paths, oversized headers and zip bombs', () => {
    assert.equal(safeZipPath('OEBPS/ch1.xhtml'), true);
    assert.equal(safeZipPath('../secret.txt'), false);
    assert.equal(safeZipPath('/etc/passwd'), false);
    assert.equal(safeZipPath('a\\b.html'), false);
    assert.equal(safeZipPath('a%2f..%2fb.html'), false);

    const safe = openZip(makeZip([{ name: '../evil.txt', data: 'no' }, { name: 'OEBPS/ok.txt', data: 'yes', deflate: true }]));
    assert.deepEqual(safe.names, ['OEBPS/ok.txt']);
    assert.equal(safe.read('../evil.txt'), null);
    assert.equal(safe.read('oebps/ok.txt').toString('utf8'), 'yes');
    assert.equal(safe.read('missing.txt'), null);

    // Real 3 MiB repetitive payload compresses well beyond the 100:1 bomb ratio even when header lies.
    const bomb = makeZip([{ name: 'bomb.txt', data: Buffer.alloc(3 * 1024 * 1024, 65), deflate: true, fakeFull: 50 }]);
    const opened = openZip(bomb);
    assert.throws(() => opened.read('bomb.txt'), /sıkıştırma oranı|boyutu/iu);

    assert.throws(() => openZip(makeZip([{ name: 'huge.bin', data: 'x', fakeFull: 200 * 1024 * 1024 }])), /boyut sınırı/iu);
    assert.throws(() => openZip(Buffer.from('not a zip')), /geçerli bir ZIP/iu);
});

test('EPUB handles RTL, fixed-layout, SVG covers, missing chapters and malformed hrefs', () => {
    const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Şiir Kitabı</dc:title>
    <dc:language>ar</dc:language>
    <dc:subject>Poetry</dc:subject>
    <meta property="rendition:layout">pre-paginated</meta>
    <!-- <item id="fake" href="fake.xhtml" media-type="application/xhtml+xml"/> -->
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml" properties="rendition:layout-reflowable"/>
    <item id="c3" href="missing.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine page-progression-direction="rtl">
    <itemref idref="c1"/>
    <itemref idref="c2"/>
    <itemref idref="c3"/>
  </spine>
  <guide><reference type="cover" href="cover.xhtml"/></guide>
</package>`;
    const nav = `<html xmlns="http://www.w3.org/1999/xhtml"><body><nav epub:type="toc landmarks"><ol>
        <li><a href="cover.xhtml">Cover</a><ol><li><a href="ch2.xhtml#s1">Part 1</a></li></ol></li>
        <li><a href="missing.xhtml">Missing</a></li>
        <li><a href="bad%E0%A4%A.xhtml">Broken URI</a></li>
    </ol></nav></body></html>`;
    const coverPage = `<html xmlns="http://www.w3.org/1999/xhtml"><body><svg viewBox="0 0 100 150"><script>alert(1)</script><rect width="100" height="150"/></svg></body></html>`;
    const epub = readEpub(makeZip([
        { name: 'META-INF/container.xml', data: '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>' },
        { name: 'OEBPS/content.opf', data: opf },
        { name: 'OEBPS/nav.xhtml', data: nav },
        { name: 'OEBPS/cover.xhtml', data: coverPage },
        { name: 'OEBPS/ch2.xhtml', data: '<html dir="rtl"><body><h1 id="s1">مرحبًا</h1></body></html>' }
    ]));

    assert.equal(epub.format, 'epub');
    assert.equal(epub.title, 'Şiir Kitabı');
    assert.equal(epub.language, 'ar');
    assert.equal(epub.direction, 'rtl');
    assert.equal(epub.layout, 'pre-paginated');
    assert.deepEqual(epub.chapterMeta.map(meta => meta.layout), ['pre-paginated', 'reflowable', 'pre-paginated']);
    assert.deepEqual(epub.missing, ['OEBPS/missing.xhtml']);
    assert.equal(epub.text('OEBPS/missing.xhtml'), '');
    assert.deepEqual(epub.contents.map(item => [item.title, item.chapter, item.level, item.id]), [
        ['Cover', 0, 1, ''],
        ['Part 1', 1, 2, 's1'],
        ['Missing', 2, 1, '']
    ]);
    assert.equal(epub.cover, '__cover__.svg');
    const svg = epub.read(epub.cover).toString('utf8');
    assert.match(svg, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/u);
    assert.doesNotMatch(svg, /script/iu);
});

test('HTML, HTM (UTF-16), HTMLZ and ZIP books normalize to EPUB shape', () => {
    const html = readHtmlBook(Buffer.from('<html lang="tr" dir="ltr"><head><title>Deneme</title></head><body><h1 id="a"><span id="inner">Giriş</span></h1><h2 id="b">Alt</h2><script><h1>Nope</h1></script></body></html>'), 'deneme.html');
    assert.equal(html.format, 'epub');
    assert.equal(html.title, 'Deneme');
    assert.equal(html.language, 'tr');
    assert.deepEqual(html.contents, [
        { title: 'Giriş', chapter: 0, id: 'a', level: 1 },
        { title: 'Alt', chapter: 0, id: 'b', level: 2 }
    ]);

    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<title>Türkçe</title><h1>Merhaba</h1>', 'utf16le')]);
    assert.equal(readHtmlBook(utf16, 'test.htm').title, 'Türkçe');

    const htmlz = readHtmlBook(makeZip([
        { name: 'metadata.opf', data: '<package><metadata><dc:title>Arşiv</dc:title><dc:language>en</dc:language></metadata></package>' },
        { name: 'index.html', data: '<h1>Intro</h1>' },
        { name: 'cover.svg', data: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }
    ]), 'arsiv.htmlz');
    assert.equal(htmlz.format, 'epub');
    assert.equal(htmlz.title, 'Arşiv');
    assert.equal(htmlz.cover, 'cover.svg');

    const multi = readHtmlBook(makeZip([
        { name: '__MACOSX/junk.html', data: '<h1>Junk</h1>' },
        { name: 'ch10.html', data: '<h1>Ten</h1>' },
        { name: 'ch2.html', data: '<h1>Two</h1>' },
        { name: 'ch1.html', data: '<h1>One</h1>' }
    ]), 'series.zip');
    assert.deepEqual(multi.chapters, ['ch1.html', 'ch2.html', 'ch10.html']);
    assert.deepEqual(multi.contents.map(item => [item.title, item.chapter]), [['One', 0], ['Two', 1], ['Ten', 2]]);

    assert.throws(() => readHtmlBook(makeZip([{ name: 'readme.txt', data: 'hi' }]), 'empty.zip'), /HTML/u);
});

test('copy helpers strip soft hyphens, drop sequential code line numbers and read LaTeX', () => {
    assert.equal(stripSoftHyphens('ki\u00adtap-lık'), 'kitap-lık');
    assert.equal(stripCodeLineNumbers('1  const a = 1;\n2  const b = 2;\n3  return a + b;'), 'const a = 1;\nconst b = 2;\nreturn a + b;');
    assert.equal(stripCodeLineNumbers('10  x\n11  y\n12  z'), 'x\ny\nz');
    assert.equal(stripCodeLineNumbers('1  only one\n2  two'), '1  only one\n2  two');
    assert.equal(stripCodeLineNumbers('1  a\n3  b\n4  c'), '1  a\n3  b\n4  c');
    assert.equal(cleanCopiedText('1\tfoo\u00adbar\n\n\n\n2\tbaz\n3\tqux', { isCode: true }), 'foobar\n\nbaz\nqux');

    assert.equal(latexOf({ dataset: { latex: 'x^2 + y^2' } }), 'x^2 + y^2');
    assert.equal(latexOf({ querySelector: sel => sel.includes('application/x-tex') ? { textContent: ' \\frac{1}{2} ' } : null }), '\\frac{1}{2}');
});

test('upload and download routes accept html, htm, htmlz and zip books', async t => {
    const { call } = await startServer(t);
    const html = await call('POST', '/books?name=kitap.html', Buffer.from('<title>Tek Sayfa</title><h1>Bölüm</h1>'));
    assert.equal(html.status, 201);
    assert.equal(html.json.title, 'Tek Sayfa');
    assert.match((await call('GET', `/books/${html.json.id}/epub`)).headers.get('content-disposition'), /\.html/u);

    const htmlzBytes = makeZip([{ name: 'index.html', data: '<title>Paket</title><h1>İlk</h1>' }]);
    const htmlz = await call('POST', '/books?name=paket.htmlz', htmlzBytes);
    assert.equal(htmlz.status, 201);
    assert.equal(htmlz.json.title, 'Paket');

    const fakeZip = await call('POST', '/books?name=bozuk.zip', Buffer.from('not a zip'));
    assert.equal(fakeZip.status, 422);

    const unsupported = await call('POST', '/books?name=dosya.docx', Buffer.from('x'));
    assert.equal(unsupported.status, 415);
});
