// Tests for the React chat drawer's history notch, resize/fullscreen, unified context popover, and character chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fauxAssistantMessage } from '@earendil-works/pi-ai';
import { createStreamStore, normalizeChatOptions, pickValidModel } from '../frontend/src/hooks/chatStream.js';
import { fauxAccounts, makeEpub, startServer } from './helpers.mjs';

const puppeteer = await import('puppeteer').then(module => module.default, () => null);
const skip = !puppeteer || !fs.existsSync(await puppeteer.executablePath());

/** Generates a silent WAV file encoded in base64 for speech playback tests. */
function silence(ms) {
    const size = 8 * ms;
    const file = Buffer.alloc(44 + size, 128);
    file.write('RIFF');
    file.writeUInt32LE(36 + size, 4);
    file.write('WAVEfmt ', 8);
    [[16, 16, 4], [1, 20, 2], [1, 22, 2], [8000, 24, 4], [8000, 28, 4], [1, 32, 2], [8, 34, 2]]
        .forEach(([value, at, bytes]) => file.writeUIntLE(value, at, bytes));
    file.write('data', 36);
    file.writeUInt32LE(size, 40);
    return file.toString('base64');
}

const PORTRAIT_SVG = '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#8ac1b3"/><g id="mouth-closed"/><g id="mouth-open"/><g id="eyes-closed"/></svg>';

/** The drawer slides in; a click lands on it once it stands still. */
const still = page => page.waitForFunction(() => { const drawer = document.querySelector('#personal-ai.open'); return drawer && !drawer.getAnimations().length && drawer.getBoundingClientRect().right <= innerWidth; });

async function openSite(t, { width = 1280, accounts, speech } = {}) {
    const server = await startServer(t, { accounts, speech });
    const browser = await puppeteer.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage();
    const problems = [];
    t.after(() => browser.close());
    await page.setViewport({ width, height: 800 });
    page.on('pageerror', error => problems.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
    return { ...server, page, problems };
}

test('stream store, option normalization, and model fallback stay consistent', () => {
    const store = createStreamStore();
    let calls = 0;
    const unsubscribe = store.subscribe(() => { calls += 1; });
    store.update({ active: true, text: 'Merhaba' });
    assert.deepEqual([store.getSnapshot().active, store.getSnapshot().text, calls], [true, 'Merhaba', 1]);
    store.reset();
    assert.deepEqual([store.getSnapshot().active, store.getSnapshot().text, calls], [false, '', 2]);
    unsubscribe();
    store.update({ text: 'after' });
    assert.equal(calls, 2);

    assert.deepEqual(
        normalizeChatOptions({ scope: 'auto', books: [], spoilers: false }, { scope: '', books: null, spoilers: 1 }),
        { scope: 'auto', books: [], spoilers: true }
    );

    const accounts = [
        { id: 'off', linked: false, models: [{ id: 'x', levels: ['low'] }] },
        { id: 'ok', linked: true, models: [{ id: 'm1', levels: ['low', 'high'] }] }
    ];
    assert.deepEqual(pickValidModel(accounts, { provider: 'off', model: 'x' }), { provider: 'ok', model: 'm1', level: 'low' });
    assert.deepEqual(pickValidModel(accounts, { provider: 'ok', model: 'm1', level: 'high' }), { provider: 'ok', model: 'm1', level: 'high' });
    assert.deepEqual(pickValidModel(accounts, { provider: 'ok', model: 'm1', level: 'nope' }), { provider: 'ok', model: 'm1', level: 'low' });
});

test('history notch, edge resize persistence, fullscreen toggle, and unified context popover', { skip }, async t => {
    const { accounts, model } = await fauxAccounts(t);
    const { page, call, site, problems } = await openSite(t, { accounts });
    const book = (await call('POST', '/books?name=x.epub', makeEpub())).json;
    model.setResponses([() => fauxAssistantMessage('Kısa yanıt.')]);

    await page.goto(`${site}/book/${book.id}`);
    await page.waitForFunction(() => document.querySelector('.view') && !document.querySelector('.waiting'));
    await page.$eval('[aria-label="Kitapla sohbet"]', button => button.click());
    await page.waitForSelector('#personal-ai.open #ai-question');
    await still(page);

    // History drawer starts closed behind the side notch and occupies zero width.
    assert.equal(await page.$eval('#personal-ai', el => el.classList.contains('has-sidebar')), false);
    assert.equal(await page.$eval('#ai-sidebar', el => el.inert), true);
    const widthBefore = await page.$eval('#personal-ai', el => el.getBoundingClientRect().width);
    assert.ok(widthBefore >= 430 && widthBefore <= 450, `expected default width ~440, got ${widthBefore}`);

    // Unified context popover holds scope, spoiler toggle, and passage textarea.
    const summaryBefore = await page.$eval('#ai-context-btn', el => el.textContent);
    assert.match(summaryBefore, /Akıllı/u);
    assert.match(summaryBefore, /Korumalı/u);
    await page.click('#ai-context-btn');
    await page.waitForSelector('#ai-context-popover #ai-scope-mode');
    assert.ok(await page.$('#ai-context-popover #ai-spoiler-toggle'));
    assert.ok(await page.$('#ai-context-popover #ai-passage'));
    await page.click('#ai-spoiler-toggle');
    assert.match(await page.$eval('#ai-context-btn', el => el.textContent), /Spoiler açık/u);
    await page.keyboard.press('Escape');
    assert.equal(await page.$('#ai-context-popover'), null);

    // Send a message so history has one saved chat, then open via the notch tab.
    await page.type('#ai-question', 'Selam');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ai-answer');
    await page.click('#ai-history-tab');
    await page.waitForSelector('#personal-ai.has-sidebar #ai-chat-list .ai-chat-pick');
    assert.equal(await page.$eval('#ai-sidebar', el => el.inert), false);
    assert.match(await page.$eval('#ai-chat-list', el => el.textContent), /Selam/u);
    await page.click('#ai-history-tab');
    await page.waitForFunction(() => !document.querySelector('#personal-ai').classList.contains('has-sidebar'));

    // Edge-drag resize persists across reload.
    const handle = await (await page.$('.ai-resize-handle')).boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x - 160, handle.y + handle.height / 2, { steps: 5 });
    await page.mouse.up();
    const resized = await page.$eval('#personal-ai', el => Math.round(el.getBoundingClientRect().width));
    assert.ok(resized >= 570 && resized <= 630, `expected resized width ~600, got ${resized}`);

    // Fullscreen expands to viewport width; Escape restores drawer without closing it.
    await page.click('#ai-fullscreen');
    await page.waitForSelector('#personal-ai.is-fullscreen');
    await still(page);
    const fullWidth = await page.$eval('#personal-ai', el => Math.round(el.getBoundingClientRect().width));
    assert.equal(fullWidth, 1280);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#personal-ai').classList.contains('is-fullscreen'));
    assert.equal(await page.$eval('#personal-ai', el => el.classList.contains('open')), true);

    await page.reload();
    await page.waitForFunction(() => document.querySelector('.view') && !document.querySelector('.waiting'));
    await page.$eval('[aria-label="Kitapla sohbet"]', button => button.click());
    await page.waitForSelector('#personal-ai.open');
    await still(page);
    const persisted = await page.$eval('#personal-ai', el => Math.round(el.getBoundingClientRect().width));
    assert.ok(Math.abs(persisted - resized) <= 4, `expected persisted width ${resized}, got ${persisted}`);

    // The drawer that stays open goes along to another book and to the library.
    const other = (await call('POST', '/books?name=y.epub', makeEpub({ chapters: 5 }))).json;
    const label = () => page.$eval('#ai-location', el => el.textContent), before = await label();
    await page.evaluate(id => { history.pushState(null, '', `/book/${id}`); dispatchEvent(new PopStateEvent('popstate')); }, other.id);
    await page.waitForFunction(() => document.querySelector('.view') && !document.querySelector('.waiting'));
    await page.$eval('.view', view => { view.scrollTop = view.scrollHeight; });
    await page.waitForFunction(old => document.querySelector('#ai-location').textContent !== old, { timeout: 4000 }, before);
    await page.evaluate(() => { history.pushState(null, '', '/'); dispatchEvent(new PopStateEvent('popstate')); });
    await page.waitForFunction(() => document.querySelector('#ai-location').textContent === 'Kütüphane', { timeout: 4000 });
    await page.goto(`${site}/book/${book.id}`);
    await page.waitForFunction(() => document.querySelector('.view') && !document.querySelector('.waiting'));
    await page.$eval('[aria-label="Kitapla sohbet"]', button => button.click());

    // Phone layout uses full screen width with zero horizontal overflow.
    await page.setViewport({ width: 390, height: 800 });
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(await page.$eval('#personal-ai', el => Math.round(el.getBoundingClientRect().width)), 390);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(problems.filter(problem => !/fonts\.g/u.test(problem)), []);
});

test('character chat from wiki: talk bridge, pinned chat, portrait frames, voice, and spoiler lock', { skip }, async t => {
    const askedSpeech = [];
    const speech = {
        voices: async () => [
            { name: 'tr-TR-EmelNeural', locale: 'tr-TR' },
            { name: 'tr-TR-AhmetNeural', locale: 'tr-TR' }
        ],
        say: async (text, voice) => {
            askedSpeech.push({ text, voice });
            return { audio: silence(80), words: [[0, 0]] };
        }
    };
    const { accounts, model } = await fauxAccounts(t);
    const { page, call, store, site, problems } = await openSite(t, { accounts, speech });
    const book = (await call('POST', '/books?name=x.epub', makeEpub({ chapters: 2, paragraphs: 6 }))).json;
    const { lastInsertRowid: wikiId } = store.db.prepare("INSERT INTO wikis (book, kind, language, current, created) VALUES (?, 'fiction', 'Türkçe', 1, 1)").run(book.id);
    const { lastInsertRowid: articleId } = store.db.prepare("INSERT INTO wiki_articles (wiki, place, topic, title, character) VALUES (?, 0, 'Kişiler', 'Fenerci', 'male')").run(wikiId);
    store.db.prepare("INSERT INTO wiki_facts (article, place, text, quote, section, char) VALUES (?, 0, 'Feneri yakar.', '1.1 The lamp', 0, 10)").run(articleId);
    store.db.prepare("INSERT INTO wiki_facts (article, place, text, quote, section, char) VALUES (?, 1, 'Gece uyur.', '2.5 The lamp', 1, 400)").run(articleId);
    await call('PUT', `/books/${book.id}/position`, { place: { block: 'b3', char: 0 }, progress: 20, revision: 0 });

    // First model call draws the portrait SVG; second answers in character without spoilers.
    let characterSystem = '';
    model.setResponses([
        () => fauxAssistantMessage(PORTRAIT_SVG),
        context => { characterSystem = JSON.stringify(context); return fauxAssistantMessage('İyi akşamlar okur.'); }
    ]);

    await page.goto(`${site}/wiki`);
    await page.waitForSelector('.wiki-talk', { visible: true });
    await page.$eval('.wiki-talk', el => el.scrollIntoView({ block: 'center' }));
    const talkRect = await page.$eval('.wiki-talk', el => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return { x: r.x, y: r.y, w: r.width, h: r.height, display: s.display, vis: s.visibility, pe: s.pointerEvents };
    });
    assert.ok(talkRect.w > 0 && talkRect.h > 0, `wiki-talk has zero rect: ${JSON.stringify(talkRect)}`);
    await page.click('.wiki-talk');
    await page.waitForSelector('#personal-ai.open.has-character #ai-stage');
    await still(page);

    // Spoiler toggle is locked in character mode and character knows only up to reading progress.
    await page.click('#ai-context-btn');
    await page.waitForSelector('#ai-spoiler-toggle');
    const spoilerState = await page.$eval('#ai-spoiler-toggle', el => [el.disabled, el.getAttribute('aria-pressed')]);
    assert.deepEqual(spoilerState, [true, 'true']);
    await page.keyboard.press('Escape');

    // Style switch keeps SVG active and disables image when provider lacks image support.
    assert.equal(await page.$eval('[data-style="svg"]', el => el.getAttribute('aria-pressed')), 'true');
    assert.equal(await page.$eval('[data-style="image"]', el => el.disabled), true);

    // Wait for auto-drawn three-frame portrait to load as blob images.
    await page.waitForFunction(() => document.querySelectorAll('#ai-face img').length === 3, { timeout: 8000 });
    assert.equal(await page.$eval('#ai-face img.on', el => el.getAttribute('src')?.startsWith('blob:')), true);

    // A face that is drawn is not drawn again when the character is picked again.
    let drawn = 0;
    page.on('request', request => { if (request.method() === 'POST' && /portrait$/u.test(request.url())) drawn += 1; });
    await page.$eval('#ai-new-chat', button => button.click());
    await page.waitForFunction(() => document.querySelector('#ai-title').textContent !== 'Fenerci');
    await page.$eval('.wiki-talk', button => button.click());
    await page.waitForFunction(() => document.querySelector('#ai-title').textContent === 'Fenerci' && document.querySelectorAll('#ai-face img').length === 3);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(drawn, 0);

    // Voice selector persists choice to server and triggers speech greeting.
    await page.waitForSelector('#ai-voice');
    await page.select('#ai-voice', 'tr-TR-EmelNeural');
    await new Promise(resolve => setTimeout(resolve, 250));
    const [listed] = (await call('GET', `/books/${book.id}/characters`)).json.characters;
    assert.equal(listed.voice, 'tr-TR-EmelNeural');

    // Asking the character answers in role, speaks automatically, and pins the character to this chat.
    await page.type('#ai-question', 'Merhaba');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ai-answer .ai-listen');
    assert.match(characterSystem, /You are Fenerci/u);
    assert.doesNotMatch(characterSystem, /Gece uyur/u);
    assert.ok(askedSpeech.some(entry => entry.voice === 'tr-TR-EmelNeural' && /İyi akşamlar okur/u.test(entry.text)));

    // Starting a new chat returns to the assistant; reopening the saved chat brings Fenerci back.
    await page.waitForSelector('#ai-new-chat:not(:disabled)');
    await page.click('#ai-new-chat');
    await page.waitForFunction(() => !document.querySelector('#personal-ai').classList.contains('has-character'));
    await page.click('#ai-history-tab');
    await page.waitForSelector('#personal-ai.has-sidebar #ai-chat-list .ai-chat-pick');
    await page.$eval('#ai-chat-list .ai-chat-pick', button => button.click());
    await page.waitForSelector('#personal-ai.has-character #ai-stage');
    assert.equal(await page.$eval('#ai-title', el => el.textContent), 'Fenerci');
    assert.deepEqual(problems.filter(problem => !/fonts\.g/u.test(problem)), []);
});
