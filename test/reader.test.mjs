// The site in a real browser, as a reader uses it. Skipped where there is no Chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { documentHtml } from '../document/html.mjs';
import { fauxAccounts, startServer, makePdf, makeEpub } from './helpers.mjs';

const puppeteer = await import('puppeteer').then(module => module.default, () => null), skip = !puppeteer || !fs.existsSync(await puppeteer.executablePath());
const FULL = 'the lamp stood by the window and the rain went on all through';
const PAGES = Array.from({ length: 12 }, (_, p) => [[`Part ${p + 1}`, 60, 540, 18], ...Array.from({ length: 30 }, (_, i) => [`${p + 1}-${i + 1} ${FULL}`, 60, 510 - i * 15])]);

async function openSite(t, width = 1000, { bars = false, ...more } = {}) {
    const server = await startServer(t, more), browser = await puppeteer.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'], ...(bars && { ignoreDefaultArgs: ['--hide-scrollbars'] }) }), page = await browser.newPage(), problems = [];
    t.after(() => browser.close());
    await page.setViewport({ width, height: 800 });
    page.on('pageerror', error => problems.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
    const add = async (name, bytes) => (await server.call('POST', `/books?name=${name}`, bytes)).json;
    const read = async book => { await page.goto(`${server.site}/book/${book.id}`); await page.waitForFunction(() => document.querySelector('.view') && !document.querySelector('.waiting')); };
    const settled = () => new Promise(resolve => setTimeout(resolve, 1100));
    return { ...server, page, problems, add, read, settled, click: label => page.$eval(`[aria-label="${label}"]`, element => element.click()), where: () => page.$eval('.where', element => element.textContent) };
}
const scrolled = page => page.$eval('.view', view => view.scrollTop), near = (actual, expected, most) => assert.ok(Math.abs(actual - expected) <= most, `${actual} is not within ${most} of ${expected}`);

test('the place stays through a reload, another size and pages', { skip }, async t => {
    const { page, add, read, settled, problems, click } = await openSite(t), book = await add('x.epub', makeEpub());
    await read(book);
    await page.$eval('.view', view => view.scrollBy(0, 4000));
    await settled();
    await read(book);
    const place = await scrolled(page);
    near(place, 4000, 40);   // the line that was cut by the top of the screen is now whole
    for (const width of [640, 1000, 640, 1000]) { await page.setViewport({ width, height: 800 }); await settled(); }
    near(await scrolled(page), place, 3);
    await click('Ayarlar');
    await page.evaluate(() => document.querySelector('[data-mode=paged]').click());
    await page.keyboard.press('Escape');
    const spread = await page.$eval('.view', view => view.scrollLeft);
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft');
    assert.equal(await page.$eval('.view', view => view.scrollLeft), spread);
    assert.ok(spread > 0);
    const [words, arrow] = await page.evaluate(() => { const view = document.querySelector('.view'), side = (view.clientWidth - parseFloat(view.style.getPropertyValue('--band'))) / 2; return [view.getBoundingClientRect().right - side, document.querySelector('.turn .next .round').getBoundingClientRect().left]; });
    assert.ok(words <= arrow, 'the button does not stand on the words');
    assert.deepEqual(problems, []);
});

test('contents, search, a note and a bookmark in a PDF', { skip }, async t => {
    const { page, add, read, settled, click, where, call, problems } = await openSite(t, 390), book = await add('x.pdf', makePdf(PAGES.map(lines => lines.map(([text, ...more], i) => [i === 20 ? `${text}!` : text, ...more]))));
    await read(book);
    await page.waitForFunction(() => document.querySelector('.where').textContent.includes('1 / 12'));   // a book not yet begun says so too
    assert.equal(await page.$eval('.toc-sidebar', el => el.inert), true);
    await click('İçindekiler');
    assert.equal(await page.$eval('.toc-sidebar', el => el.inert), false);
    await page.evaluate(() => [...document.querySelectorAll('.contents button')].find(button => /Part 7/u.test(button.textContent)).click());
    assert.equal(await page.$eval('.toc-sidebar', el => el.inert), true);
    assert.equal(await page.$eval('.link-return-toast', el => el.hidden), false);
    await settled();
    assert.match(await where(), /Part 7 {2}· {2}7 \/ 12/u);
    await page.waitForFunction(() => document.querySelector('.link-return-toast').hidden && !document.querySelector('.link-return-setting').hidden, { timeout: 6000 });
    await page.waitForFunction(() => { const sheet = document.querySelectorAll('.printed')[6], own = sheet.getBoundingClientRect(), box = document.querySelector('.originals').getBoundingClientRect(), image = sheet.firstChild; return own.top < box.bottom && own.bottom > box.top && image.complete && image.naturalWidth > 0; }, { timeout: 5000 });   // the page being read is the one shown
    await page.keyboard.down('Control'); await page.keyboard.press('f'); await page.keyboard.up('Control');
    await page.type('.book-search input', '9-20 THE LAMP');
    await page.waitForSelector('.results button');
    assert.equal(await page.$$eval('.results button', list => list.length), 1);
    await page.$eval('.results button', button => button.click());
    await settled();
    assert.match(await where(), /9 \/ 12/u);
    await page.evaluate(() => { const element = [...document.querySelectorAll('.text p')].find(p => p.textContent.includes('9-20')), node = element.firstChild, at = node.data.indexOf('9-20'); getSelection().setBaseAndExtent(node, at, node, at + 13); });
    await page.waitForSelector('.pop:not([hidden])');
    await page.click('.pop button');
    await page.waitForSelector('dialog textarea');
    await page.keyboard.type('lamba'); await page.keyboard.press('Tab');
    await settled();
    const [note] = (await call('GET', '/notes')).json;
    assert.deepEqual([note.quote, note.text, note.place.length], ['9-20 the lamp', 'lamba', 13]);
    await page.keyboard.press('Escape');
    await click('Ayraç'); await page.click('.bookmark-place-btn');
    const line = await page.evaluate(() => { const element = [...document.querySelectorAll('.text p')].find(p => p.textContent.includes('9-20')), node = element.firstChild, range = document.createRange(), at = node.data.indexOf('9-21'); range.setStart(node, at); range.setEnd(node, at + 2); const view = document.querySelector('.view'); view.scrollTop += range.getBoundingClientRect().top - view.getBoundingClientRect().top - 80; const box = range.getBoundingClientRect(); return [box.left + 2, box.top + 5]; });
    await page.mouse.click(...line);
    await page.waitForFunction(() => CSS.highlights.has('mark'));
    await read(book);
    assert.match(await page.evaluate(() => String([...CSS.highlights.get('mark')][0])), /^9-21/u, 'the sentence that was touched');
    assert.deepEqual(problems, []);
});

test('the library adds, renames, finds and deletes a book, on a phone too', { skip }, async t => {
    const { page, site, folder, problems, settled } = await openSite(t, 390), file = path.join(folder, 'deneme_kitabi.pdf');
    fs.writeFileSync(file, makePdf(PAGES.slice(0, 1)));
    await page.goto(site);
    await (await page.$('input[type=file]')).uploadFile(file);
    await page.waitForSelector('[aria-label="deneme kitabi kitabını düzenle"]');
    await page.click('[aria-label="deneme kitabi kitabını düzenle"]');
    await page.$eval('dialog input:not([type])', input => { input.value = 'Yağmur'; });
    await page.click('dialog .main');
    await page.waitForSelector('[aria-label="Yağmur kitabını düzenle"]');
    await page.type('input[type=search]', 'yagmur');
    assert.equal(await page.$$eval('.book', list => list.length), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is no wider than the phone');
    await page.click('[aria-label="Yağmur kitabını düzenle"]');
    await page.click('dialog .quiet.danger'); await page.click('dialog .main.danger');
    await settled();
    assert.equal(await page.$$eval('.book', list => list.length), 0);
    assert.deepEqual(problems, []);
});

test('a book cannot run anything', { skip }, async t => {
    const { page, add, read, site, problems } = await openSite(t), book = await add('x.epub', makeEpub({ chapters: 1, paragraphs: 2 }));
    await read(book);
    // Serve reader-core and its frontend/src imports from disk without adding test-only server routes.
    const rootDir = path.resolve(import.meta.dirname, '..');
    const allowedRoots = [path.join(rootDir, 'reader-core'), path.join(rootDir, 'frontend', 'src')];
    await page.setRequestInterception(true);
    page.on('request', request => {
        const url = new URL(request.url());
        if (url.origin === site && /^\/(?:reader-core|frontend\/src)\//u.test(url.pathname)) {
            const file = path.resolve(rootDir, `.${url.pathname}`);
            if (allowedRoots.some(root => file.startsWith(root + path.sep)) && fs.existsSync(file) && fs.statSync(file).isFile()) {
                request.respond({ status: 200, contentType: 'text/javascript; charset=utf-8', body: fs.readFileSync(file) });
                return;
            }
        }
        request.continue();
    });
    const left = await page.evaluate(async () => {
        const { readChapters } = await import('/reader-core/epub.js'), xhtml = `<html xmlns="http://www.w3.org/1999/xhtml"><head><style>body p { color: red }</style></head><body onload="x()"><script>window.ran = 1</script><p onclick="x()">Text <a href="javascript:x()">link</a></p><iframe src="/"></iframe><img src="a.png" onerror="window.ran = 1"/></body></html>`;
        const { sections, style } = await readChapters('none', { chapters: [{ file: 'a/b.xhtml', xhtml }] });
        // Pages that turn to the left say nothing of the letters: Japanese runs to the right, Arabic to the left.
        const turned = await readChapters('none', { direction: 'rtl', chapters: ['走った。', 'كتاب.'].map((text, i) => ({ file: `${i}.xhtml`, xhtml: `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>${text}</p></body></html>` })) });
        document.body.append(...turned.sections);
        const ways = turned.sections.map(section => getComputedStyle(section).direction); turned.sections.forEach(section => section.remove());
        return [sections[0].innerHTML, style, ways];
    });
    assert.deepEqual(left[2], ['ltr', 'rtl']);
    assert.doesNotMatch(left[0], /script|iframe|onclick|onerror|javascript/u);
    assert.match(left[0], /src="\/api\/books\/none\/files\/a\/a\.png"/u);
    assert.match(left[1], /@scope \(\.s0\) \{\s*:scope p \{ color: red \}/u);
    assert.deepEqual(problems, []);
});

test("a publisher's book keeps its own look, its language, and room for the numbers of its lists", { skip }, async t => {
    const { page, add, read, problems } = await openSite(t);
    await read(await add('x.html', Buffer.from(`<html><head><title>Kitap</title><style>p { hyphens: auto } .back { margin-left: 50pt; text-indent: -50pt } .out { margin-left: 30px; text-indent: -30px }</style></head><body><h2>The first part</h2>
        <ol><li>One</li><li class="back">PART II of the book and what is in it<ol><li>Inner</li></ol></li></ol><p class="out">${'It was the best of times and it was the worst of times. '.repeat(20)}</p><table><tr><td>a</td><td>b</td></tr></table></body></html>`)));
    const seen = await page.evaluate(() => {
        const left = element => { const range = document.createRange(); range.selectNodeContents(element); return range.getClientRects()[0].left; }, [one, two, inner] = document.querySelectorAll('.text li'), style = (query, name) => getComputedStyle(document.querySelector(`.text ${query}`))[name];
        return { language: document.querySelector('.text').lang, hyphens: style('.out', 'hyphens'), weight: style('h2', 'fontWeight'), margin: style('.out', 'marginLeft'), room: parseFloat(style('td', 'paddingLeft')), apart: left(two) - left(one), deeper: left(inner) > left(two) };
    });
    assert.ok(seen.room > 5); assert.ok(Math.abs(seen.apart) < 1, `the number would lie under the words: ${seen.apart}`);
    assert.deepEqual([seen.language, seen.hyphens, seen.weight, seen.margin, seen.deeper], ['en', 'manual', '700', '30px', true]);
    assert.deepEqual(problems, []);
});

test('the phone wiki opens the library map and book titles fit beside the assistant', { skip }, async t => {
    const { page, add, site } = await openSite(t, 390);
    const title = 'The lamp by the window and the rain that went on all through the night';
    await add('lamp.epub', makeEpub({ title, chapters: 1, paragraphs: 1 }));
    await page.goto(`${site}/wiki`);
    await page.waitForSelector('#wiki-mobile-book option');
    await page.waitForSelector('#wiki-library', { visible: true });
    await page.click('#wiki-library');
    await page.waitForSelector('.atlas-update-toggle');
    assert.equal(new URL(page.url()).search, '?library');
    await page.click('.atlas-update-toggle');
    await page.waitForSelector('.atlas-scope-title', { visible: true });
    const checkTitle = async () => {
        const { width, overflow } = await page.$eval('.atlas-scope-title', el => {
            const list = el.closest('.atlas-books-list');
            return { width: el.offsetWidth, overflow: list.scrollWidth - list.clientWidth };
        });
        assert.ok(width >= 120, `book title has only ${width}px`);
        assert.equal(overflow, 0);
    };
    await checkTitle();
    await page.setViewport({ width: 1200, height: 900 });
    await page.click('.library-shortcut[aria-label="Yapay zekâ"]');
    await page.waitForFunction(() => document.querySelector('#personal-ai.open') && document.querySelector('.atlas-books-list').clientWidth < 440);
    await checkTitle();
    await page.select('.atlas-scope select', 'nonfiction');
    await page.waitForSelector('.atlas-scope input[type="text"]', { visible: true });
    await checkTitle();
});

test('the top bar stays whole beside the assistant, and the map says what ties its concepts', { skip }, async t => {
    const { page, add, site, problems } = await openSite(t, 1200), note = (title, text, section) => ({ title, text, quote: title, kind: 'event', pos: { section, sectionChar: 0 } });
    const [one, two] = [await add('one.epub', makeEpub({ title: 'Saga 1' })), await add('two.epub', makeEpub({ title: 'Saga 2' }))];
    await page.evaluateOnNewDocument(graph => {
        const { json } = Response.prototype;
        Response.prototype.json = async function () { const data = await json.call(this); if (data && 'graph' in data && 'books' in data) data.graph = graph; return data; };
    }, {
        groups: [{ title: 'Saga', books: [0, 1] }], maps: [], editionPairs: [], wikiEntries: [],
        series: [{ name: 'Saga', books: [{ book: 0, bookId: one.id, order: 1 }, { book: 1, bookId: two.id, order: 2 }] }],
        documents: [
            { id: one.id, title: 'Saga 1', kind: 'fiction', total: 3, notes: [note('Lamp', 'It burns.', 0), note('Door', 'It opens.', 1)], links: [{ from: 0, to: 1, relation: 'stands beside', why: 'It lights the way in.' }] },
            { id: two.id, title: 'Saga 2', kind: 'fiction', total: 3, notes: [note('Old lamp', 'It is found.', 2)], links: [] }
        ],
        links: [{ from: { book: 0, note: 0 }, to: { book: 1, note: 0 }, relation: 'found again', why: 'The owner knows it.' }],
        themes: [{ title: 'Light', summary: 'It stays.', books: [0, 1], refs: [{ book: 0, note: 0 }, { book: 1, note: 0 }] }]
    });
    await page.goto(site);
    await page.waitForSelector('.library-add-book');
    const spill = () => page.evaluate(() => {
        const bar = document.querySelector('.library-bar').getBoundingClientRect(), parts = [...document.querySelectorAll('.library-title, .library-tabs > *, .library-actions > *')].map(part => part.getBoundingClientRect());
        return Math.max(...parts.map(({ right }) => right)) > bar.right + 1 || bar.right > document.querySelector('#root').getBoundingClientRect().right + 1;
    });
    for (const open of [false, true]) {
        if (open) { await page.click('.library-shortcut[aria-label="Yapay zekâ"]'); await page.waitForSelector('#personal-ai.open'); }
        for (const width of open ? [1200, 1300, 1400, 1500, 1600] : [360, 600, 830, 1070, 1200, 1500]) {
            await page.setViewport({ width, height: 800 });
            assert.equal(await spill(), false, `the bar spills at ${width}px, the assistant ${open ? 'open' : 'closed'}`);
        }
    }

    await page.setViewport({ width: 1200, height: 800 });
    await page.goto(`${site}/wiki?library`);
    const words = () => page.$eval('.atlas-detail', card => card.innerText.replace(/\s+/gu, ' ')), press = (selector, name) => page.$$eval(selector, (all, name) => all.find(one => one.textContent.includes(name)).click(), name);
    await page.waitForSelector('.wiki-metro-stop');
    await page.click('.wiki-hud-btn.is-full');
    await page.waitForFunction(() => document.fullscreenElement);
    await press('.wiki-metro-stop', 'Lamp');
    await page.waitForFunction(() => !document.fullscreenElement && document.activeElement.matches('.atlas-detail') && document.activeElement.getBoundingClientRect().top < innerHeight / 2);
    assert.match(await words(), /Lamp Kavram · event · Saga 1 · Bölüm 1 .*It burns\..* Saga 2 Bölüm 3 Old lamp found again The owner knows it\. .*Bölüm 2 Door stands beside It lights the way in\./u);
    await press('.atlas-detail header button', 'Haritaya dön');
    await page.waitForFunction(() => { const { top } = document.querySelector('.wiki-map-shell').getBoundingClientRect(); return top > -40 && top < innerHeight / 2; });
    assert.ok(await page.$('.atlas-detail'), 'the card waits below the map');
    await press('.atlas-link-name', 'Saga 2');
    await page.waitForFunction(() => document.querySelector('.atlas-detail h3').textContent === 'Saga 2');
    assert.match(await words(), /Saga 1 Bölüm 3 Old lamp → Lamp Bölüm 1 found again The owner knows it\./u);
    assert.deepEqual(problems, []);
});

test('which text a PDF opens with is chosen in the library and in the reader', { skip }, async t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-choice-')), engine = path.join(folder, 'engine.mjs');
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    fs.writeFileSync(path.join(folder, 'text.pdf'), makePdf([[['Read from the picture.', 60, 540]]]));
    fs.writeFileSync(engine, "import fs from 'node:fs'; fs.copyFileSync(new URL('text.pdf', import.meta.url), process.argv[3]);");
    const { page, add, call, site, problems, read } = await openSite(t, 1200, { engine }), book = await add('own.pdf', makePdf([[['Words of its own.', 60, 540]]])), at = `/books/${book.id}/ocr`;
    await page.evaluateOnNewDocument(() => localStorage.setItem('look.now', JSON.stringify({ pdf: 'text' })));
    await call('POST', at, {});
    for (let i = 0; i < 100 && (await call('GET', at)).json.job.state !== 'done'; i += 1) await new Promise(resolve => setTimeout(resolve, 50));
    const shows = words => page.waitForFunction(words => document.querySelector('.view')?.textContent.includes(words), {}, words);
    await read(book); await shows('Words of its own.');

    await page.goto(site);
    await page.click('.book-text-toggle');
    const press = async name => { await page.waitForFunction(name => [...document.querySelectorAll('.book-text-menu [role=menuitem]')].some(item => item.textContent === name), {}, name); await page.$$eval('.book-text-menu [role=menuitem]', (items, name) => items.find(item => item.textContent === name).click(), name); };
    await press('OCR metniyle aç');
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('OCR metniyle'));
    await read(book); await shows('Read from the picture.');

    await page.$eval('[aria-label="Ayarlar"]', button => button.click());
    await page.$eval('.text-layer-panel', panel => { panel.open = true; });
    await page.waitForSelector('.text-layer-form select option[value="own"]');
    assert.equal(await page.$eval('.text-layer-form select:has(option[value="own"])', select => select.value), 'read');
    await page.select('.text-layer-form select:has(option[value="own"])', 'own');
    await shows('Words of its own.');
    assert.deepEqual(problems, []);
});

test('a page that needs no scroll bar is reached from one that does, and left again', { skip }, async t => {
    const { page, read, add, problems } = await openSite(t, 1000, { bars: true }), long = Array.from({ length: 40 }, (_, i) => [`Line ${i + 1} of a page that is longer than the screen.`, 60, 560 - 13 * i, 10]);
    const book = await add('bars.pdf', makePdf([[['The first short page.', 60, 540]], long, [['The second short page.', 60, 540]], long, [['The last page.', 60, 540]]]));
    await page.evaluateOnNewDocument(() => localStorage.setItem('look.now', JSON.stringify({ pdf: 'text', mode: 'paged', size: 26 })));
    await read(book);
    const now = async () => Number(/(\d+) \/ 5/u.exec(await page.$eval('.where', element => element.textContent))[1]), turned = [];
    assert.ok(await page.evaluate(() => { const probe = document.body.appendChild(document.createElement('div')); probe.style.cssText = 'overflow: scroll; width: 100px'; const wide = probe.offsetWidth - probe.clientWidth; probe.remove(); return wide > 0; }), 'scroll bars take room here');
    for (const key of [...Array(4).fill('ArrowRight'), ...Array(4).fill('ArrowLeft')]) { await page.keyboard.press(key); await new Promise(resolve => setTimeout(resolve, 250)); turned.push(await now()); }
    assert.deepEqual(turned, [2, 3, 4, 5, 4, 3, 2, 1]);
    // Pushing the wheel back begins at the foot of a page.
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.evaluate(() => { document.querySelector('.view').scrollTop = 0; }); await page.mouse.move(500, 400);
    await new Promise(resolve => setTimeout(resolve, 500)); await page.mouse.wheel({ deltaY: -200 }); await new Promise(resolve => setTimeout(resolve, 600));
    assert.equal(await now(), 3); await page.mouse.wheel({ deltaY: -200 }); await new Promise(resolve => setTimeout(resolve, 600)); assert.equal(await now(), 2);
    assert.deepEqual(problems, []);
});

test('a selection drawn over the printed page follows the pointer, also between the lines and past their ends', { skip }, async t => {
    const { page, read, add, problems } = await openSite(t, 1100), lines = ['First line of the printed page, a long one.', 'Second line of it, long as well as the first.', 'Third.', 'Fourth line, which is a long one once again.', 'Fifth line, where the pointer goes down first.'];
    const book = await add('drawn.pdf', makePdf([[...lines.map((text, i) => [text, 60, 540 - 40 * i]), ['Far below them stands the last line of the page.', 60, 80]]]));
    // The words are out of reach of the page itself, so the test keeps their root.
    await page.evaluateOnNewDocument(() => {
        localStorage.setItem('look.now', JSON.stringify({ pdf: 'original' }));
        const { attachShadow } = Element.prototype;
        Element.prototype.attachShadow = function (options) { const root = attachShadow.call(this, { ...options, mode: 'open' }); if (this.className === 'page-words') globalThis.words = root; return root; };
    });
    await read(book);
    await page.waitForFunction(() => globalThis.words?.querySelectorAll('span').length > 5);
    const boxes = await page.evaluate(() => [...globalThis.words.querySelectorAll('span')].map(span => { const range = document.createRange(); range.selectNodeContents(span); const { left, right, top, bottom } = range.getBoundingClientRect(); return { left, right, top, bottom }; }));
    const chosen = () => page.evaluate(() => { const selection = globalThis.words.getSelection(); return selection.rangeCount ? String(selection).replace(/\s+/gu, ' ').trim() : ''; }), from = boxes[4], x = from.left + 150;
    await page.mouse.move(x, (from.top + from.bottom) / 2); await page.mouse.down();
    let before = 0;
    for (let y = from.top; y > boxes[0].top; y -= 4) {   // straight up, past the end of the short third line
        await page.mouse.move(x, y);
        const now = await chosen();
        assert.ok(now.length >= before - 1 && !now.includes('last line'), `at ${Math.round(y)} it leapt: ${now}`);
        before = now.length;
    }
    await page.mouse.up();
    assert.match(await chosen(), /printed page, a long one\. Second line .* Third\. Fourth line, .* Fifth line/u);
    assert.deepEqual(problems, []);
});

test('a note of the old reader is found by its words', { skip }, async t => {
    const { page, add, call, site, problems } = await openSite(t), book = await add('x.epub', makeEpub());
    await call('POST', `/books/${book.id}/notes`, { quote: '2.30 The lamp stood by the window', text: '', place: { section: 1, char: 12 } });   // the count is far off
    await page.goto(`${site}/notes`);
    await page.waitForSelector('.quote');
    await page.click('.quote');
    await page.waitForFunction(() => CSS.highlights.has('notes'));
    assert.deepEqual(await page.evaluate(() => ['found', 'notes'].map(kind => String([...CSS.highlights.get(kind)][0]))), Array(2).fill('2.30 The lamp stood by the window'));
    assert.deepEqual(problems, []);
});

test('books are put in order by dragging, by keys, and the order is undone', { skip }, async t => {
    const { page, site, add, call, problems, settled } = await openSite(t);
    for (const title of ['Bir', 'Iki', 'Uc', 'Dort']) await add(`${title}.epub`, makeEpub({ title, chapters: 1, paragraphs: 1 }));
    await call('PATCH', '/library', { sort: 'title' });
    await page.goto(site);
    await page.waitForSelector('.book');
    const names = () => page.$$eval('.name', list => list.map(name => name.textContent)), middle = async i => { const box = await (await page.$$('.book .cover'))[i].boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
    const drag = async (from, to, end = () => page.mouse.up()) => { await page.mouse.move(...await middle(from)); await page.mouse.down(); await page.mouse.move(...await middle(to), { steps: 3 }); await end(); };
    assert.deepEqual(await names(), ['Bir', 'Dort', 'Iki', 'Uc']);
    await drag(0, 2);
    assert.deepEqual(await names(), ['Dort', 'Iki', 'Bir', 'Uc']);
    assert.equal(await page.$eval('[aria-label="Kitapları sırala"]', select => select.value), 'own');
    await settled();
    await page.reload(); await page.waitForSelector('.book');
    assert.deepEqual(await names(), ['Dort', 'Iki', 'Bir', 'Uc']);
    await drag(3, 0, async () => { await page.keyboard.press('Escape'); await page.mouse.up(); });
    assert.deepEqual(await names(), ['Dort', 'Iki', 'Bir', 'Uc']);
    await page.focus('.book a');
    await page.keyboard.down('Shift'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift');
    assert.deepEqual(await names(), ['Iki', 'Dort', 'Bir', 'Uc']);
    await page.click('#toast button');
    assert.deepEqual(await names(), ['Dort', 'Iki', 'Bir', 'Uc']);
    assert.equal(new URL(page.url()).pathname, '/', 'a drag opens no book');
    assert.deepEqual(problems, []);
});

test('the page has its own colour, and every setting of the look works and stays', { skip }, async t => {
    const { page, add, read, click, problems, settled } = await openSite(t, 1300);
    const book = await add('x.pdf', makePdf(PAGES.map(lines => lines.map(([text, x, y, size], i) => [text, size || i % 5 !== 1 ? x : x + 15, y, size]))));
    await read(book);
    const style = (selector, name) => page.$eval(selector, (element, key) => getComputedStyle(element)[key], name), set = (label, value) => page.$eval(`[aria-label="${label}"]`, (input, next) => { input.value = next; input.dispatchEvent(new Event(input.type === 'range' ? 'input' : 'change', { bubbles: true })); }, value);
    const choose = value => page.evaluate(wanted => document.querySelector(`[data-text-align=${wanted}]`).click(), value);
    assert.notEqual(await style('.text', 'backgroundColor'), await style('body', 'backgroundColor'));
    await click('Ayarlar');
    for (const [label, value] of [['Yazı Boyutu', '30'], ['Satır Aralığı', '1.5'], ['Paragraf Aralığı', '3'], ['Kenar Boşluğu', '30'], ['Sayfa Genişliği', '600'], ['Yazı Tipi', 'monoBold']]) await set(label, value);
    assert.deepEqual(await page.evaluate(() => ({
        dataFont: document.documentElement.dataset.font,
        family: getComputedStyle(document.querySelector('.text p')).fontFamily,
        bodyWeight: getComputedStyle(document.querySelector('.text p')).fontWeight,
        headingWeight: getComputedStyle(document.querySelector('.text h1, .text h2')).fontWeight
    })), {
        dataFont: 'monoBold',
        family: '"Atkinson Hyperlegible Mono", ui-monospace, "Cascadia Mono", "Roboto Mono", monospace',
        bodyWeight: '700',
        headingWeight: '800'
    });
    assert.equal(await page.$$eval('.theme-slot-btn', els => els.length), 5);
    assert.equal(await page.$eval('.theme-slot-btn[data-slot="4"]', el => el.classList.contains('is-empty-custom')), true);
    await click('Sayfa Rengi (İç Kısım)');
    await page.waitForSelector('dialog.color-studio-modal[open] hex-color-picker');
    const setPickerColor = hex => page.evaluate(value => {
        const picker = document.querySelector('dialog.color-studio-modal hex-color-picker');
        picker.dispatchEvent(new CustomEvent('color-changed', { detail: { value } }));
    }, hex);
    await setPickerColor('#202d38');
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--page').trim()), '#202d38');
    await page.click('.studio-save-btn');
    assert.equal(await page.$$eval('.saved-color-slot.filled', els => els.length), 1);
    // Overwriting a built-in preset (slot 2) requires confirmation: cancel preserves default, confirm overwrites.
    await page.click('.studio-theme-slot-btn[data-theme-slot="1"]');
    await page.waitForSelector('dialog.confirm-modal[open]');
    await page.click('dialog.confirm-modal .mode-btn');
    await page.waitForFunction(() => !document.querySelector('dialog.confirm-modal[open]'));
    assert.equal(await page.$eval('.theme-slot-btn[data-slot="1"]', el => el.classList.contains('is-custom')), false);
    await page.click('.studio-theme-slot-btn[data-theme-slot="1"]');
    await page.waitForSelector('dialog.confirm-modal[open]');
    await page.click('dialog.confirm-modal .jump-submit-btn');
    await page.waitForFunction(() => !document.querySelector('dialog.confirm-modal[open]'));
    assert.equal(await page.$eval('.theme-slot-btn[data-slot="1"]', el => el.classList.contains('is-custom')), true);
    // First save into empty custom slot 5 needs no confirmation; overwriting custom slot 5 asks confirmation and keeps previous custom as 6th theme.
    await page.click('.studio-theme-slot-btn[data-theme-slot="4"]');
    assert.equal(await page.$('dialog.confirm-modal[open]'), null);
    assert.equal(await page.$eval('.theme-slot-btn[data-slot="4"]', el => el.classList.contains('is-empty-custom')), false);
    await setPickerColor('#3b2430');
    await page.click('.studio-theme-slot-btn[data-theme-slot="4"]');
    await page.waitForSelector('dialog.confirm-modal[open]');
    await page.click('dialog.confirm-modal .jump-submit-btn');
    await page.waitForFunction(() => !document.querySelector('dialog.confirm-modal[open]'));
    await page.waitForSelector('.studio-restore-btn');
    await page.click('.color-studio-card .close-btn');
    await page.waitForFunction(() => !document.querySelector('dialog.color-studio-modal[open]'));
    // Reverting custom slot restores #202d38 (6th theme backup) and keeps #3b2430 available to toggle back.
    assert.equal(await page.$eval('.theme-restore-btn', el => el.hidden), false);
    await page.click('.theme-restore-btn');
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--page').trim()), '#202d38');
    await page.click('.theme-restore-btn');
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--page').trim()), '#3b2430');
    // Clicking overridden preset slot 2 restores the saved custom #202d38 page color.
    await page.click('.theme-slot-btn[data-slot="1"]');
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--page').trim()), '#202d38');
    await choose('left');
    const look = async () => [await style('.text', 'fontSize'), await style('.text', 'lineHeight'), await style('.text', 'paddingLeft'), await style('.text', 'maxWidth'), await style('.text p + p', 'marginTop'), await page.evaluate(() => document.documentElement.dataset.align)];
    assert.deepEqual(await look(), ['30px', '45px', '30px', '600px', '90px', 'left']);
    await read(book);
    assert.deepEqual(await look(), ['30px', '45px', '30px', '600px', '90px', 'left']);
    await click('Ayarlar'); await page.select('[aria-label="PDF Görünümü"]', 'original');
    assert.deepEqual(await page.evaluate(() => ({
        fontHidden: document.querySelector('[aria-label="Yazı Tipi"]').closest('.setting-group').hidden,
        sizeHidden: document.querySelector('[aria-label="Yazı Boyutu"]').closest('.setting-group').hidden,
        pageColorHidden: document.querySelector('[aria-label="Sayfa Rengi (İç Kısım)"]').closest('.setting-group').hidden,
        inkColorHidden: document.querySelector('[aria-label="Yazı Rengi"]').closest('.setting-group').hidden,
        outerColorHidden: document.querySelector('[aria-label="Arkaplan Rengi (Dış Kısım)"]').closest('.setting-group').hidden,
        pdfViewHidden: document.querySelector('[aria-label="PDF Görünümü"]').closest('.setting-group').hidden,
    })), { fontHidden: true, sizeHidden: true, pageColorHidden: true, inkColorHidden: true, outerColorHidden: false, pdfViewHidden: false });
    await page.keyboard.press('Escape');
    await settled();
    await page.$eval('.originals', element => { element.scrollTop = element.scrollHeight; });
    await page.waitForFunction(() => document.querySelector('.where').textContent.includes('12 / 12'));
    await click('Ayarlar'); await page.select('[aria-label="PDF Görünümü"]', 'text');
    assert.equal(await page.$eval('[aria-label="Yazı Tipi"]', el => el.closest('.setting-group').hidden), false);
    await page.waitForFunction(() => document.querySelector('.where').textContent.includes('12 / 12'));
    assert.deepEqual(problems.filter(problem => !/fonts\.g/u.test(problem)), []);
});

test('finds are stepped through, a jump leads back, and the bar tucks away', { skip }, async t => {
    const { page, add, read, click, where, problems } = await openSite(t), book = await add('x.pdf', makePdf(PAGES));
    await read(book);
    const count = () => page.$eval('.find', bar => bar.hidden ? '' : bar.textContent);
    await page.keyboard.down('Control'); await page.keyboard.press('f'); await page.keyboard.up('Control');
    await page.type('.book-search input', 'part'); await page.keyboard.press('Enter');
    assert.match(await count(), /part · 1 \/ 12/u);
    await page.keyboard.press('F3');
    assert.match(await count(), /2 \/ 12/u);
    await page.keyboard.down('Shift'); await page.keyboard.press('F3'); await page.keyboard.press('F3'); await page.keyboard.up('Shift');
    assert.match(await count(), /12 \/ 12/u);
    await page.keyboard.press('Escape');
    assert.equal(await count(), '');
    await page.keyboard.press('g'); await page.type('dialog input[type=number]', '8'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.where').textContent.includes('8 / 12'));
    await page.click('.link-return-toast');
    await page.waitForFunction(() => !document.querySelector('.where').textContent.includes('8 / 12'));
    const shown = () => page.$eval('.head', head => head.classList.contains('shown'));
    await page.$eval('.head', head => head.classList.remove('shown'));
    const at = async part => { const box = await (await page.$('.view')).boundingBox(); await page.mouse.click(box.x + box.width * part, box.y + box.height / 2); };
    await at(0.5); assert.equal(await shown(), true);
    await new Promise(resolve => setTimeout(resolve, 500)); await at(0.5); assert.equal(await shown(), false);
    await at(0.06); assert.equal(await shown(), false, 'the side of the page is not its middle');
    assert.deepEqual(problems, []);
});

test('coming back to the tab goes to where another device read on', { skip }, async t => {
    const { page, add, read, call, where, problems, settled } = await openSite(t), book = await add('x.pdf', makePdf(PAGES));
    await read(book);
    await page.$eval('.view', view => view.scrollBy(0, 900)); await settled();
    const mine = await where(), { place, revision, device } = (await call('GET', `/books/${book.id}/position`)).json;
    assert.match(device.name, /Chrome/u);
    const there = await page.evaluate(() => [...document.querySelectorAll('.text p')].find(p => p.textContent.includes('6-9')).id);
    assert.equal((await call('PUT', `/books/${book.id}/position`, { place: { block: there, char: 0 }, progress: 50, revision, device: { id: 'phone', name: 'telefon' } })).status, 200);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForFunction(() => document.querySelector('.where').textContent.includes('6 / 12'));
    assert.match(await page.$eval('#toast', toast => toast.textContent), /telefon/u);
    await page.click('#toast button');
    await page.waitForFunction(text => document.querySelector('.where').textContent === text, {}, mine);
    assert.ok(place.block);
    assert.deepEqual(problems, []);
});

test('the chat answers beside the book, shows its sources there, and its change is undone', { skip }, async t => {
    const { accounts, model } = await fauxAccounts(t), { page, add, read, click, store, problems } = await openSite(t, 1300, { accounts }), book = await add('x.epub', makeEpub());
    let command = `grep -n '2.30 ' books/*.txt`, asked = '', at = 0;
    model.setResponses([
        context => { asked = context.messages.at(-1).content.map(part => part.text).join(''); return fauxAssistantMessage(fauxToolCall('bash', { command })); },
        context => { at = Number(/(\d+):2\.30/u.exec(context.messages.at(-1).content[0].text)[1]); return fauxAssistantMessage(fauxToolCall('bash', { command: `sql "UPDATE books SET to_read = 1"` })); },
        () => fauxAssistantMessage(`**Lamba** burada [B1:${at}].\n\n- <img src=x onerror=alert(1)>\n- iki\n\n| a | b |\n|---|---|\n| 1 | 2 |`)
    ]);
    await read(book);
    await click('Kitapla sohbet');
    await page.waitForSelector('#ai-send:not(:disabled), #ai-question');
    await page.type('#ai-question', 'Lamba nerede?'); await page.keyboard.press('Enter');
    await page.waitForSelector('.ai-inline-cite');
    assert.match(asked, /On the screen: "[\s\S]*Lamba nerede\?$/u);
    assert.deepEqual(await page.$eval('.ai-answer', element => [element.querySelector('strong').textContent, element.querySelectorAll('li').length, element.querySelectorAll('img').length, element.querySelector('td').textContent]), ['Lamba', 2, 0, '1']);
    await page.click('.ai-inline-cite');
    await page.waitForFunction(() => CSS.highlights.has('found') && [...CSS.highlights.get('found')][0].toString().startsWith('2.30'));
    assert.match(await page.$eval('.where', element => element.textContent), /Chapter 2/u);
    assert.equal(store.book(book.id).to_read, 1);
    await page.click('.ai-msg-undo');
    await page.waitForFunction(() => !document.querySelector('.ai-msg-undo'));
    assert.equal(store.book(book.id).to_read, 0);
    await page.$eval('#ai-new-chat', button => button.click());
    await page.click('#ai-history-tab');
    await page.waitForSelector('#personal-ai.has-sidebar #ai-chat-list .ai-chat-pick');
    await page.$eval('#ai-chat-list .ai-chat-pick', button => button.click());
    await page.waitForSelector('.ai-inline-cite');
    assert.equal(await page.$eval('.ai-user', element => element.textContent), 'Lamba nerede?');
    assert.deepEqual(problems, []);
});

test('words of a printed page are selected where they stand and copied, its links lead on, and reading aloud does not meet them', { skip }, async t => {
    const { page, add, read, settled, where, problems } = await openSite(t), pdf = await PDFDocument.load(makePdf(PAGES)), first = pdf.getPage(0);
    first.node.set(PDFName.of('Annots'), pdf.context.obj([{ Type: 'Annot', Subtype: 'Link', Rect: [60, 530, 200, 560], Border: [0, 0, 0], Dest: [pdf.getPage(6).ref, PDFName.of('Fit')] }, { Type: 'Annot', Subtype: 'Link', Rect: [60, 60, 200, 80], A: { S: 'URI', URI: PDFString.of('https://example.org/') } }]));
    await read(await add('links.pdf', Buffer.from(await pdf.save())));
    await page.waitForSelector('.printed-link');
    assert.deepEqual(await page.$$eval('.printed:first-child .printed-link', links => links.map(link => link.getAttribute('href'))), ['#page-7', 'https://example.org/']);
    // The first line of the page, from its left end to its right one: it starts at 60 of 420 points across and 510 of 600 up.
    const sheet = await (await page.$('.printed')).boundingBox(), x = part => sheet.x + part * sheet.width, y = sheet.y + sheet.height * (1 - 513 / 600);
    await page.mouse.move(x(61 / 420), y); await page.mouse.down(); await page.mouse.move(x(200 / 420), y, { steps: 5 }); await page.mouse.up();
    const chosen = await page.evaluate(() => getSelection().toString());
    assert.ok(chosen.length > 20 && PAGES[0][1][0].startsWith(chosen), chosen);
    assert.equal(await page.$eval('.page-words', host => host.textContent + (host.shadowRoot ? 'open' : '')), '', 'the words are closed away from what goes through the page');
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.click('.printed-link');
    await settled();
    assert.match(await where(), /7 \/ 12/u);
    assert.deepEqual(problems, []);
});

test('a printed page is made larger and smaller around the mouse, and stays sharp', { skip }, async t => {
    const { page, add, read, click, settled, problems } = await openSite(t, 1300), book = await add('x.pdf', makePdf(PAGES));
    await read(book);
    await click('Ayarlar'); await page.evaluate(() => { const views = document.querySelector('.pdf-view-setting select'); views.value = 'original'; views.dispatchEvent(new Event('change')); }); await page.keyboard.press('Escape');
    await settled();
    const size = () => page.$eval('.printed', sheet => sheet.offsetWidth), under = () => page.evaluate(() => { const sheet = document.elementsFromPoint(500, 400).find(element => element.matches('.printed')), box = sheet.getBoundingClientRect(); return [sheet.firstChild.alt, (500 - box.left) / box.width, (400 - box.top) / box.height]; });
    const [name, across, down] = await under(), first = await size();
    await page.mouse.move(500, 400); await page.keyboard.down('Control');
    for (let i = 0; i < 6; i += 1) await page.mouse.wheel({ deltaY: -60 });
    await page.keyboard.up('Control');
    assert.ok(await size() > first * 2);
    const now = await under();
    assert.equal(now[0], name); near(now[1], across, 0.02); near(now[2], down, 0.02);
    await page.waitForSelector('.piece');
    assert.ok(await page.evaluate(() => { const piece = document.querySelector('.piece'); return Math.abs(piece.naturalWidth - piece.offsetWidth) < 3; }), 'one dot of the picture for one of the screen');
    await click('PDF uzaklaştır (Ctrl -)'); const smaller = await size();
    await page.keyboard.down('Control'); await page.keyboard.press('0'); await page.keyboard.up('Control');
    assert.ok(await size() < smaller && await page.$eval('.printed', sheet => sheet.offsetHeight <= innerHeight));
    assert.equal(await page.$eval('.view', view => view.parentElement.offsetHeight), 0);
    assert.deepEqual(problems, []);
});

/** Silence of `ms`, as a WAV file. */
function silence(ms) { const size = 8 * ms, file = Buffer.alloc(44 + size, 128); file.write('RIFF'); file.writeUInt32LE(36 + size, 4); file.write('WAVEfmt ', 8); [[16, 16, 4], [1, 20, 2], [1, 22, 2], [8000, 24, 4], [8000, 28, 4], [1, 32, 2], [8, 34, 2]].forEach(([value, at, bytes]) => file.writeUIntLE(value, at, bytes)); file.write('data', 36); file.writeUInt32LE(size, 40); return file.toString('base64'); }

test('it reads aloud from the place, marks each word, waits, goes on and follows', { skip }, async t => {
    const asked = [], speech = { voices: async () => [{ name: 'tr-TR-EmelNeural', locale: 'tr-TR' }, { name: 'en-US-AvaNeural', locale: 'en-US' }], say: async (text, voice) => { asked.push([text, voice]); const words = [...text.matchAll(/\S+/gu)].map((word, i) => [word.index, i * 25]); return { audio: silence(words.length * 25 + 50), words }; } };
    const { page, add, read, click, problems } = await openSite(t, 1000, { speech }), book = await add('x.epub', makeEpub());
    await read(book);
    await page.$eval('.view', view => view.scrollBy(0, 1500)); await new Promise(resolve => setTimeout(resolve, 200));
    const word = () => page.evaluate(() => String([...CSS.highlights.get('word') || []][0] || '')), top = () => scrolled(page), start = await top();
    await click('Sesli Oku');
    await page.waitForFunction(() => CSS.highlights.has('word'));
    assert.equal(asked[0][1], 'en-US-AvaNeural', 'the voice speaks the language of the book');
    assert.ok(asked[0][0].length < 300 && await page.$('.spoken'));
    await page.waitForFunction(from => document.querySelector('.view').scrollTop > from + 300, {}, start);   // it has read on, and the page went along
    await click('Sesli okumayı duraklat'); await new Promise(resolve => setTimeout(resolve, 150));
    const paused = await word(); await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(await word(), paused);
    await click('Sesli okumayı sürdür');
    await page.$eval('.view', view => { view.scrollTop = 0; }); await new Promise(resolve => setTimeout(resolve, 600));
    assert.ok(await top() < 50, 'the reader has scrolled away and is left alone');
    await page.evaluate(() => { window.asked = [...document.querySelectorAll('.text p')].find(p => p.getBoundingClientRect().top > 200); });
    const box = await page.evaluate(() => { const rect = window.asked.getBoundingClientRect(); return [rect.left + 120, rect.top + 14]; });
    await page.mouse.click(...box);
    await page.waitForFunction(() => document.querySelector('.spoken') === window.asked, { timeout: 4000 });
    await click('Sonraki paragraf');
    await page.waitForFunction(() => document.querySelector('.spoken')?.previousElementSibling === window.asked, { timeout: 4000 });
    await click('Sesli okumayı bitir');
    assert.equal(await page.$('.spoken'), null);
    assert.deepEqual(problems, []);
});

test('reading aloud highlights the spoken word on the original PDF page without opening its closed shadow root', { skip }, async t => {
    const speech = { voices: async () => [{ name: 'en-US-AvaNeural', locale: 'en-US' }], say: async text => { const words = [...text.matchAll(/\S+/gu)].map((word, i) => [word.index, i * 60]); return { audio: silence(words.length * 60 + 80), words }; } };
    const { page, add, read, click, settled, problems } = await openSite(t, 1000, { speech }), book = await add('orig.pdf', makePdf(PAGES));
    await read(book);
    await click('Ayarlar'); await page.evaluate(() => { const views = document.querySelector('.pdf-view-setting select'); views.value = 'original'; views.dispatchEvent(new Event('change')); }); await page.keyboard.press('Escape');
    // Reload directly into Original PDF mode and start Read Aloud without scrolling first.
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.desk[data-show="original"]') && !document.querySelector('.waiting'));
    await page.waitForSelector('.page-words');
    await click('Sesli Oku');
    await page.waitForFunction(() => {
        const set = CSS.highlights.get('word');
        if (!set || set.size < 2) return false;
        const sheet = document.querySelector('.printed')?.getBoundingClientRect();
        return [...set].some(range => {
            const rect = range.getBoundingClientRect();
            return sheet && rect.width > 0 && rect.height > 0 && rect.left >= sheet.left - 1 && rect.right <= sheet.right + 1 && rect.top >= sheet.top - 1 && rect.bottom <= sheet.bottom + 1;
        });
    }, { timeout: 6000 });
    assert.equal(await page.$eval('.page-words', host => host.textContent + (host.shadowRoot ? 'open' : '')), '', 'closed shadow root stays closed');
    await click('Sesli okumayı bitir');
    assert.equal(await page.evaluate(() => CSS.highlights.has('word')), false);
    assert.deepEqual(problems, []);
});

test('reading aloud in paged mode still turns the page after a word split across the column break', { skip }, async t => {
    // Repeat a soft-hyphenated word so one deterministically splits across the column 1 -> column 2 page break.
    const longBody = Array.from({ length: 180 }, (_, i) => `${i % 9 === 0 ? 'extra\u00adordi\u00adnary' : 'trans\u00adfor\u00adma\u00adtion'}`).join(' ');
    const speech = {
        voices: async () => [{ name: 'en-US-AvaNeural', locale: 'en-US' }],
        say: async text => {
            const words = [...text.matchAll(/\S+/gu)].map((word, i) => [word.index, i * 18]);
            return { audio: silence(words.length * 18 + 60), words };
        }
    };
    const { page, add, read, click, problems } = await openSite(t, 760, { speech });
    const htmlBook = Buffer.from(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Paged Hyphen</title></head><body><h1>Chapter 1</h1><p>${longBody}</p><p>${longBody}</p></body></html>`, 'utf8');
    const book = await add('paged-hyphen.html', htmlBook);
    await read(book);
    await click('Ayarlar');
    await page.evaluate(() => document.querySelector('[data-mode="paged"]').click());
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'paged' && document.querySelector('.view').scrollWidth > document.querySelector('.view').clientWidth);

    // Ensure at least one word splits across the page 1 -> page 2 break, then start reading right before it.
    const splitInfo = await page.evaluate(() => {
        const view = document.querySelector('.view'), box = view.getBoundingClientRect();
        for (const p of document.querySelectorAll('.text p')) {
            const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
            for (let node; (node = walker.nextNode());) {
                for (const m of node.data.matchAll(/\S+/gu)) {
                    const r = document.createRange();
                    r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length);
                    const rects = [...r.getClientRects()].filter(c => c.width > 0 && c.height > 0);
                    if (rects.length > 1 && Math.floor((rects[0].left - box.left) / box.width) === 0 && Math.floor((rects.at(-1).left - box.left) / box.width) === 1) {
                        const before = Math.max(0, m.index - 24);
                        const startMatch = node.data.slice(before).match(/\S+/u);
                        const selRange = document.createRange();
                        selRange.setStart(node, before + startMatch.index);
                        selRange.setEnd(node, before + startMatch.index + startMatch[0].length);
                        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(selRange);
                        return { word: m[0], rects: rects.length };
                    }
                }
            }
        }
        return null;
    });
    assert.ok(splitInfo, 'expected a hyphenated word spanning the column 1 -> column 2 break');

    await click('Sesli Oku');
    await page.waitForFunction(() => document.querySelector('.view').scrollLeft > document.querySelector('.view').clientWidth * 0.5, { timeout: 8000 });
    await click('Sesli okumayı bitir');
    assert.deepEqual(problems, []);
});

test('reading aloud recovers when browser voice engine is selected but speechSynthesis.getVoices() is empty', { skip }, async t => {
    const spokenApi = [];
    const speech = {
        voices: async () => [{ name: 'en-US-EmmaMultilingualNeural', locale: 'en-US' }],
        say: async (text, voice) => {
            spokenApi.push({ text, voice });
            return { audio: silence(120), words: [[0, 0]] };
        }
    };
    const { page, add, read, click, problems } = await openSite(t, 1000, { speech });
    const book = await add('empty-voices.html', Buffer.from('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Voice Test</title></head><body><p>Hello from a cold browser start.</p></body></html>', 'utf8'));
    await page.evaluateOnNewDocument(() => {
        localStorage.setItem('voice.engine', JSON.stringify('browser'));
        window.__browserUtterances = [];
        const ss = window.speechSynthesis;
        if (ss) {
            ss.getVoices = () => [];
            ss.speak = utterance => {
                window.__browserUtterances.push({ text: utterance.text, lang: utterance.lang, voice: utterance.voice });
                setTimeout(() => {
                    utterance.onboundary?.({ name: 'word', charIndex: 0 });
                    utterance.onend?.();
                }, 40);
            };
            ss.cancel = () => {};
        }
    });
    await read(book);

    // 1. With API voices playable and speechSynthesis.getVoices() empty, pressing Play falls back to API instead of throwing "No voices available".
    await click('Sesli Oku');
    await page.waitForFunction(() => document.querySelector('.tts-toggle').dataset.state === 'playing', { timeout: 5000 });
    assert.ok(spokenApi.length > 0, 'expected fallback to playable API voice when browser voices list is empty');
    assert.equal(spokenApi[0].voice, 'en-US-EmmaMultilingualNeural');
    await click('Sesli okumayı bitir');

    // 2. Switching explicitly to browser engine while getVoices() is still empty uses the browser default voice and still speaks.
    await page.evaluate(() => {
        const src = document.querySelector('.tts-player-card select[aria-label="Ses kaynağı"]');
        src.value = 'browser';
        src.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const browserOption = await page.$eval('.tts-player-card select[aria-label="Ses Seçimi"]', s => ({ value: s.value, count: s.options.length }));
    assert.deepEqual(browserOption, { value: '__default__', count: 1 });
    await click('Sesli Oku');
    await page.waitForFunction(() => window.__browserUtterances.length > 0, { timeout: 5000 });
    const first = await page.evaluate(() => window.__browserUtterances[0]);
    assert.equal(first.voice, null);
    assert.equal(first.lang, 'en');
    assert.deepEqual(problems, []);
});

test('a dragged book stays in its place while the hand holds still', { skip }, async t => {
    const { page, add, site } = await openSite(t);
    for (let i = 1; i <= 14; i += 1) await add(`Book ${i}.pdf`, makePdf([[[`${i}`, 60, 500]]]));
    await page.goto(site); await page.waitForFunction(() => document.querySelectorAll('[data-id]').length === 14);
    const middles = await page.$$eval('[data-id] .cover', covers => covers.map(cover => { const { left, top, width, height } = cover.getBoundingClientRect(); return [left + width / 2, top + height / 2]; })), across = middles.filter(([, y]) => y === middles[0][1]).length;
    const [x, y] = middles[across + 1];   // from the second row to the end of the first, where the others wrap around
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 20, y);
    await page.evaluate(() => { window.moves = 0; new MutationObserver(list => { window.moves += list.filter(({ addedNodes }) => addedNodes.length).length; }).observe(document.querySelector('[data-id]').parentElement, { childList: true }); });
    for (const [to, at] of [[across - 1, 60], [across, 0], [across - 1, 70], [across - 2, -60]]) {
        await page.mouse.move(middles[to][0] + at, middles[to][1], { steps: 3 });
        await new Promise(resolve => setTimeout(resolve, 60));
        const before = await page.evaluate(() => window.moves);
        await new Promise(resolve => setTimeout(resolve, 500));
        assert.equal(await page.evaluate(() => window.moves), before, 'nothing moves under a hand that holds still');
    }
    await page.mouse.up();
});

test('a dragged cover never stays behind', { skip }, async t => {
    const { page, site, add, problems } = await openSite(t);
    for (const title of ['Bir', 'Iki']) await add(`${title}.epub`, makeEpub({ title, chapters: 1, paragraphs: 1 }));
    await page.goto(site); await page.waitForSelector('.book');
    const lift = async () => { const box = await (await page.$('.book .cover')).boundingBox(); await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down(); await page.mouse.move(box.x + 90, box.y + 60, { steps: 3 }); assert.ok(await page.$('.ghost')); };
    await lift();
    await page.evaluate(() => dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 0, clientX: 300, clientY: 300 })));   // the button was let go where nobody heard it
    assert.equal(await page.$('.ghost'), null);
    await page.mouse.up(); await lift();
    await page.evaluate(() => document.querySelector('.book a').click());
    await page.waitForSelector('.view');
    assert.equal(await page.$('.ghost'), null);
    await page.mouse.up();
    assert.deepEqual(problems, []);
});

test('the PDF moves with the text without a jump, and stands page by page where the text does', { skip }, async t => {
    const { page, add, read } = await openSite(t), book = await add('x.pdf', makePdf(PAGES));
    await read(book);
    const moves = await page.evaluate(async () => {
        const text = document.querySelector('.view'), pdf = document.querySelector('.originals'), out = [];
        for (let i = 0; i < 120; i += 1) { const [a, b] = [text.scrollTop, pdf.scrollTop]; text.scrollTop += 40; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); if (text.scrollTop > a) out.push(pdf.scrollTop - b); }
        return { largest: Math.max(...out), all: out.reduce((sum, value) => sum + value, 0), sheet: document.querySelector('.printed').offsetHeight };
    });
    assert.ok(moves.all > moves.sheet && moves.largest < 0.5 * moves.sheet, JSON.stringify(moves));
    await page.evaluate(() => document.querySelector('[data-mode="paged"]').click());
    const shown = () => page.$$eval('.printed', sheets => sheets.map((sheet, i) => sheet.offsetHeight ? i + 1 : 0).filter(Boolean));
    await page.waitForFunction(() => [...document.querySelectorAll('.printed')].filter(sheet => sheet.offsetHeight).length === 1);
    // The page scrolls to its end; only a push from there brings the next one.
    const [before] = await shown(), wait = ms => new Promise(done => setTimeout(done, ms)), top = () => page.$eval('.view', view => view.scrollTop), printed = () => page.$eval('.originals', element => element.scrollTop);
    await page.mouse.move(await page.$eval('.view', view => view.getBoundingClientRect().left + 200), 400);
    await page.$eval('.view', view => { view.scrollTop = 0; }); await wait(300);
    const start = await printed();
    await page.mouse.wheel({ deltaY: 120 }); await wait(400);
    assert.ok(await top() > 0); assert.deepEqual(await shown(), [before]);
    await page.$eval('.view', view => { view.scrollTop = view.scrollHeight; }); await wait(400);
    assert.deepEqual(await shown(), [before]); assert.ok(await printed() >= start);
    await page.mouse.wheel({ deltaY: 120 }); await wait(400);
    assert.deepEqual([await shown(), await top()], [[before + 1], 0]);
    await page.mouse.wheel({ deltaY: -120 }); await wait(400);
    assert.deepEqual(await shown(), [before]); assert.ok(await top() > 0);
    await page.evaluate(() => document.querySelector('[data-mode="scroll"]').click());
    await page.waitForFunction(() => [...document.querySelectorAll('.printed')].every(sheet => sheet.offsetHeight));
});

test('a PDF never opened before begins with its first page, page by page too', { skip }, async t => {
    const { page, add, read, where, click, settled, problems } = await openSite(t);
    await read(await add('x.pdf', makePdf(PAGES)));
    await click('Ayarlar');
    await page.evaluate(() => document.querySelector('[data-mode=paged]').click()); await settled();
    await read(await add('y.pdf', makePdf(PAGES)));
    assert.match(await where(), /1 \/ 12/u);
    assert.match(await page.$eval('.shown-leaf', leaf => leaf.textContent), /Part 1/u);
    for (let i = 0; i < 6 && /1 \/ 12/u.test(await where()); i += 1) { await page.keyboard.press('PageDown'); await new Promise(resolve => setTimeout(resolve, 700)); }
    assert.match(await where(), /2 \/ 12/u);
    assert.deepEqual(problems, []);
});

test('PDF arrows turn whole sheets, and the wheel at the edge of the source turns both panes', { skip }, async t => {
    const { page, add, read, click, problems } = await openSite(t);
    await read(await add('sheets.pdf', makePdf(PAGES)));
    await click('Ayarlar');
    await page.evaluate(() => document.querySelector('[data-mode=paged]').click());
    await page.keyboard.press('Escape');
    const together = number => page.waitForFunction(n => {
        const text = document.querySelector('.shown-leaf [data-page]'), sheet = document.querySelectorAll('.printed')[n - 1];
        return text?.dataset.page === String(n) && text.offsetHeight && sheet?.offsetHeight &&
            document.querySelector('.where').textContent.includes(`${n} / 12`);
    }, {}, number);
    await together(1);
    assert.ok(await page.$eval('.view', view => view.scrollHeight > view.clientHeight));
    await page.keyboard.press('ArrowRight');
    await together(2);
    await page.$eval('.page-turn-zone.prev button', button => button.click());
    await together(1);
    const point = await page.$eval('.originals', pane => {
        pane.scrollTop = pane.scrollHeight;
        const box = pane.getBoundingClientRect();
        return [box.left + box.width / 2, box.top + box.height / 2];
    });
    await page.mouse.move(...point);
    await page.mouse.wheel({ deltaY: 120 });
    await together(2);
    await page.keyboard.press('ArrowLeft');
    await together(1);
    assert.deepEqual(problems, []);
});

test('the words in a picture are read aloud, and the picture is marked meanwhile', { skip }, async t => {
    const asked = [], speech = { voices: async () => [{ name: 'en-US-AvaNeural', locale: 'en-US' }], say: async text => { asked.push(text); return { audio: silence(3000), words: [[0, 0]] }; } };
    const { page, read, click, add, problems } = await openSite(t, 1000, { speech }), book = await add('x.pdf', makePdf(PAGES));
    // The first thing on the first page becomes a picture with words in it.
    await page.evaluateOnNewDocument(() => { const { json } = Response.prototype; Response.prototype.json = async function () { const said = await json.call(this); if (said?.html) said.html = said.html.replace(/<h(\d)([^>]*)>.*?<\/h\1>/u, '<figure$2><img src="data:," alt="" style="width: 40%"/><figcaption>Fig. 5 Layers</figcaption><span class="said">\nHigh Memory\nTimers and Interrupts</span></figure>'); return said; }; });
    await read(book);
    assert.ok(await page.$eval('.said', words => words.offsetHeight <= 1 && getComputedStyle(words).overflow === 'hidden'));
    await click('Sesli Oku');
    await page.waitForFunction(() => document.querySelector('figure.spoken'));
    assert.match(asked[0], /^Fig\. 5 Layers, High Memory, Timers and Interrupts\b/u);
    assert.deepEqual(problems.filter(problem => !/data:|ERR_/u.test(problem)), []);
});

test('a word of a picture is marked where it is printed while it is read aloud', { skip }, async t => {
    const speech = { voices: async () => [{ name: 'en-US-AvaNeural', locale: 'en-US' }], say: async () => ({ audio: silence(4000), words: [[0, 0], [5, 1500]] }) };
    const { page, read, click, add, problems } = await openSite(t, 1000, { speech }), book = await add('x.pdf', makePdf(PAGES)), picture = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='600' height='900'/>";
    const html = documentHtml([{ id: 'b1', page: 1, start: true, type: 'figure', box: { x0: 0, y0: 0, x1: 600, y1: 900 }, text: ['FROM DEMONS', 'to Dracula, it says'], places: [[[0, 4, .3, .2, .3, .1], [5, 11, .2, .6, .5, .1]], [[0, 2, .1, .8, .1, .05], [3, 11, .3, .8, .4, .05]]] }], { image: () => picture, placed: true });
    await page.evaluateOnNewDocument(html => { localStorage.setItem('look.now', JSON.stringify({ pdf: 'text' })); const { json } = Response.prototype; Response.prototype.json = async function () { const data = await json.call(this); if (data?.format === 'pdf' && data.html) Object.assign(data, { html, contents: [], pages: 1 }); return data; }; }, html);
    await read(book);
    await page.addStyleTag({ content: '.view figure { width: 600px; } .view figure > img { width: 600px; height: 900px; }' });   // (a picture from data: is not let in)
    await click('Sesli Oku');
    /** Where the word being read is marked, as parts of the picture. */
    const marked = () => page.evaluate(() => { const [range] = CSS.highlights.get('word') || [], box = document.querySelector('.view figure').getBoundingClientRect(), at = range?.getBoundingClientRect(); return at && { word: String(range), left: (at.left - box.left) / box.width, top: (at.top - box.top) / box.height }; });
    for (const [word, left, top] of [['FROM', .3, .2], ['DEMONS', .2, .6]]) {
        await page.waitForFunction(word => String([...CSS.highlights.get('word') || []][0] || '') === word, {}, word);
        const at = await marked();
        near(at.left, left, .02); near(at.top, top, .03);
    }
    assert.equal(await page.$eval('.placed > span', word => getComputedStyle(word).color), 'rgba(0, 0, 0, 0)', 'unseen');
    assert.deepEqual(problems.filter(problem => !/data:|ERR_/u.test(problem)), []);
});

test('a selection drawn over the words of a picture stays with the word it is nearest to', { skip }, async t => {
    const { page, read, add, problems } = await openSite(t, 1000), book = await add('x.pdf', makePdf(PAGES)), picture = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='600' height='240'/>";
    const at = { state: [.02, .4, .08, .07], reward: [.16, .4, .1, .07], Agent: [.45, .13, .12, .1], action: [.9, .42, .09, .07], Environment: [.38, .75, .27, .1] }, words = Object.keys(at);
    const html = documentHtml([{ id: 'b1', page: 1, start: true, type: 'figure', box: { x0: 0, y0: 0, x1: 600, y1: 240 }, text: words, places: words.map(word => [[0, word.length, ...at[word]]]) }], { image: () => picture, placed: true });
    await page.evaluateOnNewDocument(html => { localStorage.setItem('look.now', JSON.stringify({ pdf: 'text' })); const { json } = Response.prototype; Response.prototype.json = async function () { const data = await json.call(this); if (data?.format === 'pdf' && data.html) Object.assign(data, { html, contents: [], pages: 1 }); return data; }; }, html);
    await read(book);
    await page.addStyleTag({ content: '.view figure { width: 600px; } .view figure > img { width: 600px; height: 240px; }' });   // (a picture from data: is not let in)
    const { x, y } = await page.$eval('.view figure', figure => { const { x, y } = figure.getBoundingClientRect(); return { x, y }; }), to = (left, top) => page.mouse.move(x + 600 * left, y + 240 * top), chosen = () => page.evaluate(() => String(getSelection()));
    await to(.39, .8); await page.mouse.down();
    for (const [left, top] of [[.45, .8], [.5, .7], [.52, .92], [.6, .97], [.7, .8], [.78, .93], [.75, .7]]) { await to(left, top); assert.ok('Environment'.includes(await chosen()), `at ${left}, ${top}: ${await chosen()}`); assert.ok((await chosen()).length > 1); }
    assert.equal(await chosen(), 'Environment');
    await page.mouse.up();
    assert.deepEqual(problems.filter(problem => !/data:|ERR_/u.test(problem)), []);
});

test('PDF equations stay on one line for a small reduction, wrap outside groups and keep the original LaTeX', { skip }, async t => {
    const { page, add, read, site, problems, click } = await openSite(t, 1500);
    const book = await add('math.pdf', makePdf(PAGES.slice(0, 2)));
    const chain = String.raw`v(s) \doteq E[G \mid S=s] = E\left[\sum_{k=0}^{\infty} a^k R_{t+k+1} \mid S=s\right],\quad \text{for all } s \in S`;
    const fraction = String.raw`\frac{a_1+a_2+a_3+a_4+a_5+a_6+a_7+a_8+a_9+a_{10}}{\sqrt{1+x^2}}`;
    const html = documentHtml([chain, fraction, 'x=1', chain].map((latex, i) => ({
        type: 'formula', id: `b${i + 1}`, latex, page: i === 3 ? 2 : 1, start: i === 3, label: i ? '(2)' : ''
    })));
    await page.evaluateOnNewDocument(html => {
        localStorage.setItem('look.now', JSON.stringify({ pdf: 'text', width: 1500, padding: 20, size: 24 }));
        const { json } = Response.prototype;
        Response.prototype.json = async function () {
            const data = await json.call(this);
            if (data?.format === 'pdf' && data.html) Object.assign(data, { html, contents: [] });
            return data;
        };
    }, html);
    await page.browserContext().overridePermissions(site, ['clipboard-read', 'clipboard-sanitized-write']);
    await read(book);
    const natural = await page.$eval('#b1 math', math => math.getBoundingClientRect().width);
    const resize = width => page.evaluate(async width => {
        const view = document.querySelector('.view'), box = document.querySelector('#b1');
        view.style.width = `${view.offsetWidth - box.clientWidth + Math.round(width)}px`;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        return [...document.querySelectorAll('.formula')].filter(el => el.clientWidth).map(el => {
            const box = el.querySelector('.katex'), math = box.querySelector('math');
            return { overflow: box.scrollWidth - box.clientWidth, width: math.getBoundingClientRect().width,
                rows: [...math.querySelectorAll('.formula-lines > mtr')].map(tr => tr.textContent), zoom: !!el.querySelector('button') };
        });
    }, width);
    const [small] = await resize(natural * .95);
    assert.ok(small.width < natural && small.width >= natural * .9);
    assert.deepEqual([small.overflow, small.rows, small.zoom], [0, [], false]);
    const narrow = await resize(natural * .53);
    assert.deepEqual(narrow.map(row => row.overflow), [0, 0, 0, 0]);
    assert.match(narrow[0].rows[0], /S=s\]/u);
    assert.match(narrow[0].rows[1], /^=.*∑.*S=s/u);
    assert.deepEqual([narrow[1].rows, narrow[1].zoom, narrow[2].zoom], [[], true, false]);
    await page.$eval('#b1 mtd', cell => cell.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await page.waitForFunction(async latex => await navigator.clipboard.readText() === latex, {}, chain);
    await page.click('#b2 .reader-object-expand');
    assert.ok(await page.$('dialog[open] math mfrac'));
    await page.keyboard.press('=');
    assert.equal(await page.$eval('.object-zoom-reset', el => el.textContent), '125%');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { hidden: true });
    const [again] = await resize(natural * 1.25);
    assert.deepEqual([again.width, again.rows], [natural, []]);
    assert.equal(await page.$eval('#b1 annotation', el => el.textContent), chain);
    for (let width = 260; width < natural; width += 19) {
        const rows = await resize(width);
        assert.ok(rows.every(r => !r.overflow), JSON.stringify({ width, rows }));
    }
    await click('Ayarlar');
    await page.$eval('[data-mode="paged"]', el => el.click());
    await page.keyboard.press('Escape');
    await resize(natural / 2);
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.shown-leaf #b4 .formula-lines');
    assert.ok(await page.$eval('#b4 .katex', el => el.scrollWidth === el.clientWidth));
    assert.deepEqual(problems, []);
});

test('a wide table opens large from a page of the book, a note opens where one reads, a formula is copied as LaTeX', { skip }, async t => {
    const cells = Array.from({ length: 30 }, (_, i) => `<td>column${i}</td>`).join(''), words = `<p>${`${FULL} `.repeat(12)}</p>`;
    const html = `<title>Objects</title><h1>One</h1><p>Text<a href="#n1">1</a> and <math><semantics><mi>x</mi><annotation encoding="application/x-tex">x^2</annotation></semantics></math></p><table><tr>${cells}</tr></table>${words.repeat(6)}<aside id="n1" class="footnote">The note itself.</aside>`;
    const { page, add, read, site, problems } = await openSite(t), book = await add('objects.html', Buffer.from(html));
    await page.browserContext().overridePermissions(site, ['clipboard-read', 'clipboard-sanitized-write']);
    await read(book);
    await page.evaluate(() => document.querySelector('[data-mode="paged"]') || [...document.querySelectorAll('button')].find(({ ariaLabel }) => /ayar|setting/iu.test(ariaLabel || ''))?.click());
    await page.waitForSelector('[data-mode="paged"]'); await page.$eval('[data-mode="paged"]', element => element.click());
    await page.waitForSelector('.reader-object-expand'); await page.keyboard.press('Escape');
    const place = () => page.$eval('.view', view => view.scrollLeft), before = await place();
    await page.$eval('.reader-object-expand', element => element.click());
    assert.ok(await page.$('.reader-object-dialog[open] table'));
    await page.$eval('.reader-object-dialog', dialog => dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
    assert.deepEqual([await page.$('.reader-object-dialog'), await place()], [null, before]);
    await page.$eval('.view a[href*="#"]', element => element.click());
    await page.waitForFunction(() => /The note itself/u.test(document.querySelector('.epub-footnote-dialog')?.textContent));
    assert.equal(await place(), before);
    await page.keyboard.press('Escape');
    await page.$eval('.view math', element => element.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await page.waitForFunction(async () => await navigator.clipboard.readText() === 'x^2', { polling: 50, timeout: 5000 });
    assert.deepEqual(problems, []);
});

test('selection popup stays hidden during drag, sits in one row without covering text, and hides while picking a bookmark', { skip }, async t => {
    const { page, add, read, click, problems } = await openSite(t);
    const html = `<title>Select</title><p>First paragraph of gentle text that stays quiet above.</p><p>You do not have to score the winning goal in the World Cup final to feel such intense sensations during reading.</p><p>Third paragraph below that must never be accidentally swallowed by drag selection.</p>`;
    await read(await add('select.html', Buffer.from(html)));
    const coords = await page.evaluate(() => {
        const p = document.querySelectorAll('.text p')[1], node = p.firstChild, range = document.createRange();
        const at = node.data.indexOf('You'), end = node.data.indexOf('winning') + 7;
        range.setStart(node, at); range.setEnd(node, at + 1);
        const start = range.getBoundingClientRect();
        range.setStart(node, at + 2); range.setEnd(node, at + 3);
        const mid = range.getBoundingClientRect();
        range.setStart(node, end - 1); range.setEnd(node, end);
        const stop = range.getBoundingClientRect();
        return {
            start: [start.left + 1, start.top + start.height / 2],
            mid: [mid.left + 2, mid.top + mid.height / 2],
            stop: [stop.right - 1, stop.top + stop.height / 2]
        };
    });
    await page.mouse.move(...coords.start);
    await page.mouse.down();
    await page.mouse.move(...coords.mid, { steps: 6 });
    const duringMid = await page.evaluate(() => ({
        hidden: document.querySelector('.pop').hidden,
        text: getSelection().toString().trim()
    }));
    assert.equal(duringMid.hidden, true);
    assert.ok(duringMid.text.length > 0 && duringMid.text.length < 20, duringMid.text);
    await page.mouse.move(...coords.stop, { steps: 10 });
    const duringDrag = await page.evaluate(() => ({
        hidden: document.querySelector('.pop').hidden,
        text: getSelection().toString().trim()
    }));
    assert.equal(duringDrag.hidden, true);
    assert.doesNotMatch(duringDrag.text, /Third paragraph/u);
    await page.mouse.up();
    await page.waitForSelector('.pop:not([hidden])');
    const after = await page.evaluate(() => {
        const boxOf = r => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height });
        const pop = document.querySelector('.pop'), box = boxOf(pop.getBoundingClientRect());
        const buttons = [...pop.querySelectorAll('button')].map(btn => boxOf(btn.getBoundingClientRect()));
        const sel = boxOf(getSelection().getRangeAt(0).getBoundingClientRect());
        return { box, buttons, sel, text: getSelection().toString().trim(), userSelect: getComputedStyle(pop).userSelect };
    });
    assert.match(after.text, /^You do not have to score the winning/u);
    assert.doesNotMatch(after.text, /Third paragraph/u);
    assert.equal(after.userSelect, 'none');
    assert.equal(after.buttons.length, 2);
    assert.ok(Math.abs(after.buttons[0].top - after.buttons[1].top) < 4, 'buttons sit on one horizontal row');
    assert.ok(after.box.bottom <= after.sel.top || after.box.top >= after.sel.bottom, `popup must not cover selected text: ${JSON.stringify(after)}`);
    // While bookmark picker is active, neither the selection popup nor the top bar opens.
    await page.evaluate(() => getSelection().removeAllRanges());
    await click('Ayraç');
    await page.click('.bookmark-place-btn');
    await page.waitForSelector('.bookmark-picker:not([hidden])');
    await page.mouse.move(400, 4);
    await page.evaluate(() => {
        const p = document.querySelectorAll('.text p')[1], node = p.firstChild;
        getSelection().setBaseAndExtent(node, 0, node, 12);
    });
    const whilePicking = await page.evaluate(() => ({
        popHidden: document.querySelector('.pop').hidden,
        headShown: document.querySelector('.head').classList.contains('shown')
    }));
    assert.deepEqual(whilePicking, { popHidden: true, headShown: false });
    await page.keyboard.press('Escape');
    assert.deepEqual(problems, []);
});

test('covers view supports per-series ordered and folder modes on the same page with drag-to-stack and whole-series dragging', { skip }, async t => {
    const { page, site, add, call, problems, settled } = await openSite(t);
    for (const title of ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']) await add(`${title}.epub`, makeEpub({ title, chapters: 1, paragraphs: 1 }));
    await call('PATCH', '/library', { sort: 'title' });
    await page.goto(site);
    await page.waitForSelector('.book');

    // View switch has only Kapak (default) and Liste; compact/ordered toggle lives on each series itself.
    assert.deepEqual(await page.$$eval('.library-view-switch button[data-view]', els => els.map(b => [b.dataset.view, b.getAttribute('aria-pressed')])), [
        ['covers', 'true'],
        ['rows', 'false']
    ]);
    assert.equal(await page.$('.library-view-switch button[data-series-style]'), null);

    const itemNames = () => page.$$eval('.library-grid > [data-id]', items => {
        const out = [];
        const seenSeries = new Set();
        for (const el of items) {
            if (el.classList.contains('series-card')) {
                out.push(`${el.dataset.series}(${el.querySelector('.series-folder-count').textContent})`);
            } else if (el.dataset.series) {
                if (!seenSeries.has(el.dataset.series)) {
                    seenSeries.add(el.dataset.series);
                    const count = el.querySelector('.series-eyebrow-count')?.textContent || '';
                    out.push(`${el.dataset.series}(${count})`);
                }
            } else {
                out.push(el.querySelector('.name').textContent);
            }
        }
        return out;
    });
    const coverCenter = async index => {
        const box = await (await page.$$('.library-grid > [data-id] .cover'))[index].boundingBox();
        return [box.x + box.width / 2, box.y + box.height / 2];
    };

    assert.deepEqual(await itemNames(), ['Alpha', 'Beta', 'Delta', 'Epsilon', 'Gamma']);
    const [ax, ay] = await coverCenter(0);
    const [bx, by] = await coverCenter(1);

    // Drag Alpha onto Beta's cover center and hold briefly to trigger folder-like "+ Seri oluştur".
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    await page.mouse.move(bx, by, { steps: 8 });
    await page.waitForSelector('.stack-badge', { timeout: 2000 });
    assert.match(await page.$eval('.stack-badge', el => el.textContent), /Seri oluştur/u);
    assert.ok(await page.$('.book-card.stack-target'));
    await page.mouse.up();

    // Immediately shows inline preview eyebrow with "SERİ" badge, "Yeni seri", and focused rename input — NOT saved until confirmed.
    await page.waitForSelector('.series-eyebrow .library-series-input');
    assert.match(await page.$eval('.series-eyebrow-tag', el => el.textContent), /Seri/iu);
    const editState = await page.evaluate(() => {
        const input = document.querySelector('.series-eyebrow .library-series-input');
        return {
            value: input.value,
            focused: document.activeElement === input,
            selected: input.selectionStart === 0 && input.selectionEnd === input.value.length
        };
    });
    assert.deepEqual(editState, { value: 'Yeni seri', focused: true, selected: true });
    assert.equal((await call('GET', '/library')).json.books.filter(b => b.series).length, 0, 'not persisted until confirmed');

    // Clicking cancel (×) removes the pending prompt without creating any series.
    await page.click('.series-eyebrow-edit button[aria-label="İptal"]');
    await page.waitForFunction(() => !document.querySelector('.library-series-input'));
    assert.equal((await call('GET', '/library')).json.books.filter(b => b.series).length, 0, 'still no series after cancel');

    // Stack Alpha onto Beta again, type a custom series name, and confirm with Enter.
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    await page.mouse.move(bx, by, { steps: 8 });
    await page.waitForSelector('.stack-badge', { timeout: 2000 });
    await page.mouse.up();
    await page.waitForSelector('.series-eyebrow .library-series-input');
    await page.keyboard.type('Favorilerim');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.library-series-input'));
    await settled();
    assert.deepEqual(await itemNames(), ['Delta', 'Epsilon', 'Favorilerim(2)', 'Gamma']);

    // Drag Gamma onto a Favorilerim card to add Gamma inside.
    const gammaBox = await page.$eval('.library-grid > [data-series=""]:last-of-type .cover', el => {
        const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];
    });
    const favBox = await page.$eval('.library-grid > [data-series="Favorilerim"] .cover', el => {
        const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];
    });
    await page.mouse.move(...gammaBox);
    await page.mouse.down();
    await page.mouse.move(...favBox, { steps: 8 });
    await page.waitForSelector('.stack-badge', { timeout: 2000 });
    assert.match(await page.$eval('.stack-badge', el => el.textContent), /Favorilerim/u);
    await page.mouse.up();
    await settled();
    assert.deepEqual(await itemNames(), ['Delta', 'Epsilon', 'Favorilerim(3)']);

    // Drag the entire Favorilerim series via its eyebrow grip handle between Delta and Epsilon (mid-row inline!).
    const handleBox = await page.$eval('.series-eyebrow .series-drag-grip', el => {
        const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];
    });
    const epsBox = await page.$eval('.library-grid > [data-series=""]:nth-of-type(2) .cover', el => {
        const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];
    });
    await page.mouse.move(...handleBox);
    await page.mouse.down();
    await page.mouse.move(...epsBox, { steps: 6 });
    await page.mouse.up();
    await settled();
    assert.deepEqual(await itemNames(), ['Delta', 'Favorilerim(3)', 'Epsilon']);

    // Collapse ONLY this series via its own eyebrow compact button -> persists as a folder card in the exact same spot.
    await page.click('.series-eyebrow-mode');
    await page.waitForSelector('.series-card');
    assert.deepEqual(await itemNames(), ['Delta', 'Favorilerim(3)', 'Epsilon']);
    await page.reload();
    await page.waitForSelector('.series-card');
    assert.deepEqual(await itemNames(), ['Delta', 'Favorilerim(3)', 'Epsilon']);
    await page.click('.series-card .series-open');
    await page.waitForSelector('dialog.series-folder-dialog[open]');
    assert.equal(await page.$$eval('dialog.series-folder-dialog .book-card', els => els.length), 3);
    assert.ok(await page.$eval('dialog.series-folder-dialog', d => d.scrollWidth <= d.clientWidth), 'no horizontal scrollbar inside series folder dialog');
    await page.keyboard.press('Escape');
    // Expand it back to ordered inline cards from the folder card's button.
    await page.click('.series-card .remove-series-icon');
    await page.waitForSelector('.series-eyebrow');
    assert.deepEqual(await itemNames(), ['Delta', 'Favorilerim(3)', 'Epsilon']);
    // Switching to List view keeps the series grouped together without letting standalone books split it.
    await page.click('.library-view-switch button[data-view="rows"]');
    await page.waitForSelector('.library-grid[data-view="list"] .series-eyebrow');
    assert.deepEqual(await itemNames(), ['Delta', 'Favorilerim(3)', 'Epsilon']);
    // In List view, dragging a standalone row onto the middle of a series row adds it back to that series.
    const epsRow = await page.$eval('.library-grid[data-view="list"] > [data-series=""]:last-of-type', el => {
        const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];
    });
    const favRow = await page.$eval('.library-grid[data-view="list"] > [data-series="Favorilerim"]', el => {
        const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];
    });
    await page.mouse.move(...epsRow);
    await page.mouse.down();
    await page.mouse.move(...favRow, { steps: 6 });
    await page.waitForSelector('.stack-badge', { timeout: 2000 });
    assert.match(await page.$eval('.stack-badge', el => el.textContent), /Favorilerim/u);
    await page.mouse.up();
    await settled();
    assert.deepEqual(await itemNames(), ['Delta', 'Favorilerim(4)']);
    // Collapsing a series works in List view too.
    await page.click('.library-grid[data-view="list"] .series-eyebrow-mode');
    await page.waitForSelector('.library-grid[data-view="list"] .series-card');
    assert.deepEqual(await itemNames(), ['Delta', 'Favorilerim(4)']);
    assert.deepEqual(problems, []);
});
