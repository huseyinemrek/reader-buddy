import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildExtensionZipAsync } from '../extension/build.mjs';
import { createExtensionController } from '../server/controllers/extension.mjs';
import { Refusal } from '../server/http.mjs';
import { openZip } from '../server/services/zip.mjs';
import { startServer, makeEpub, makePdf } from './helpers.mjs';

const rootDir = fileURLToPath(new URL('../', import.meta.url));
const extDir = fileURLToPath(new URL('../extension/', import.meta.url));
const puppeteer = await import('puppeteer').then(module => module.default, () => null);
const skip = !puppeteer || !fs.existsSync(await puppeteer.executablePath());

/** Puts the extension in a folder of its own, so that extension/core is never made inside the repo. */
function unpack(t, bytes) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-ext-test-')), archive = openZip(bytes);
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    for (const name of archive.names.filter(name => name.startsWith('reader-extension/'))) {
        const dest = path.join(tmp, name.slice('reader-extension/'.length));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, archive.read(name));
    }
    return tmp;
}

test('buildExtensionZipAsync builds an installable zip in memory without creating extension/core', async () => {
    const coreExisted = fs.existsSync(path.join(extDir, 'core'));
    const bytes = await buildExtensionZipAsync();
    assert.equal(fs.existsSync(path.join(extDir, 'core')), coreExisted);

    const archive = openZip(bytes);
    for (const file of [
        'manifest.json', 'rules.json', 'background.js', 'content.js', 'player.js', 'watcher.js', 'speech-bridge.js',
        'article.js', 'pdf-page.js', 'pdf-blocks.js', 'speech.html', 'speech.js',
        'account.js', 'options.html', 'options.js', 'highlight.css', 'words.js',
        'icons/16.png', 'icons/32.png', 'icons/48.png', 'icons/128.png',
        'core/aloud.js', 'core/spoken.js', 'core/text.js', 'core/fold.js', 'core/ui.js',
        'core/bridge.js', 'core/voice.js', 'core/edge-speech.js', 'core/sec-ms-gec.js', 'core/api.js', 'core/i18n.js', 'core/words/tr.js', 'core/words/en.js'
    ]) {
        assert.ok(archive.has(`reader-extension/${file}`), `missing ${file} in zip`);
    }
    const manifest = JSON.parse(archive.read('reader-extension/manifest.json').toString('utf8'));
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.commands['toggle-reading'].suggested_key.default, 'Alt+P');
});

test('the extension listens only to the site it was taken from, and a failed build is a Refusal', async () => {
    const connectable = async host => {
        const { bytes } = await createExtensionController().download({ headers: { host } });
        return JSON.parse(openZip(bytes).read('reader-extension/manifest.json').toString('utf8')).externally_connectable;
    };
    assert.deepEqual(await connectable('kitap.example.org'), { matches: ['http://kitap.example.org/*', 'https://kitap.example.org/*'] });
    assert.deepEqual(await connectable('127.0.0.1:3500'), { matches: ['http://127.0.0.1:3500/*', 'https://127.0.0.1:3500/*'] });
    assert.equal(await connectable('*'), undefined);
    const failing = createExtensionController({ buildZip: async () => { throw new Error('boom'); } });
    await assert.rejects(() => failing.download({ headers: {} }), error => error instanceof Refusal && error.status === 500 && error.key === 'server.noExtension');
});

test('edge-speech generates valid Sec-MS-GEC tokens, SSML parts and word maps', async t => {
    const tmp = unpack(t, await buildExtensionZipAsync());
    const { createEdgeSpeech, generateSecMsGec, serviceRate, serviceVoice, speechParts, wordMapper } = await import(pathToFileURL(path.join(tmp, 'core/edge-speech.js')).href);

    const tokenA = generateSecMsGec(1700000100);
    const tokenB = generateSecMsGec(1700000200);
    assert.match(tokenA, /^[0-9A-F]{16}-[0-9A-F]{64}$/u);
    assert.equal(tokenA, tokenB, 'same 5-minute window produces identical token');

    assert.equal(serviceVoice('tr-TR-EmelNeural'), 'Microsoft Server Speech Text to Speech Voice (tr-TR, EmelNeural)');
    assert.equal(serviceVoice('en-US-AvaMultilingualNeural'), 'Microsoft Server Speech Text to Speech Voice (en-US, AvaMultilingualNeural)');
    assert.equal(serviceRate(1.5), '+50%');
    assert.equal(serviceRate(3), '+100%');
    assert.equal(serviceRate(0.25), '-50%');

    const longText = `${'Alpha & Beta gamma. '.repeat(260)}End.`;
    const parts = speechParts(longText);
    assert.ok(parts.length >= 2);
    for (const part of parts) {
        assert.ok(Buffer.byteLength(part, 'utf8') <= 4096);
        assert.ok(!part.endsWith('&') && !part.endsWith('&amp'), 'never splits inside an XML entity');
    }

    const map = wordMapper('The lamp, the 3 shadows. End');
    assert.deepEqual(['The', 'the', 'shadows', 'End'].map(map), [0, 10, 16, 25]);

    let opened = 0;
    const direct = createEdgeSpeech({ connection: () => { opened += 1; return { url: 'ws://unused' }; }, retryMs: 5 });
    await assert.rejects(async () => { for await (const _ of direct('\u0007 \n', 'en-US-AvaNeural', 1)) {} });
    assert.equal(opened, 0, 'blank/control-only text fails before opening a WebSocket');
});

function silence(ms) {
    const size = 8 * ms, file = Buffer.alloc(44 + size, 128);
    file.write('RIFF'); file.writeUInt32LE(36 + size, 4); file.write('WAVEfmt ', 8);
    [[16, 16, 4], [1, 20, 2], [1, 22, 2], [8000, 24, 4], [8000, 28, 4], [1, 32, 2], [8, 34, 2]]
        .forEach(([value, at, bytes]) => file.writeUIntLE(value, at, bytes));
    file.write('data', 36); file.writeUInt32LE(size, 40);
    return file.toString('base64');
}

test('extension extracts main article, highlights words, steps paragraphs and follows growing text', { skip }, async t => {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Rainy Night Report</title>
<style>body{margin:0;font:16px/1.6 sans-serif}main{max-width:700px;margin:20px auto}.sr-only{position:absolute;overflow:hidden;width:1px;height:1px}</style>
</head><body>
<nav><a href="/">Home</a> <a href="/world">World</a> <a href="/tech">Tech</a></nav>
<div class="ad-banner">Buy umbrellas now! Limited offer today.</div>
<main><article>
<h1>Rainy Night Report</h1>
<p id="p1">First paragraph of the main story, with enough words and commas, so readability picks this container cleanly.</p>
<p id="p2">Second paragraph continues the story with clear sentences, describing the street lights and steady rain.</p>
<p id="p3">Third paragraph brings more detail, while hidden and screen-reader notes stay silent.</p>
<span class="sr-only">Screen reader only text</span>
<p hidden>Hidden text that must never be spoken.</p>
</article></main>
<aside class="related-news"><p>Related story link one and two and three.</p></aside>
<section class="comments"><p>Reader comment that is not part of the article.</p></section>
</body></html>`;

    const archive = openZip(await buildExtensionZipAsync());
    const server = http.createServer((req, res) => {
        const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
        if (urlPath === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
        const zipEntry = urlPath.startsWith('/ext/') ? `reader-extension/${urlPath.slice('/ext/'.length)}` : null;
        if (!zipEntry || !archive.has(zipEntry)) { res.writeHead(404); res.end(); return; }
        const type = urlPath.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
        res.writeHead(200, { 'Content-Type': type });
        res.end(archive.read(zipEntry));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const browser = await puppeteer.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
    t.after(() => browser.close());

    const page = await browser.newPage(), problems = [];
    page.on('pageerror', err => problems.push(String(err)));
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(origin);

    const extracted = await page.evaluate(async () => {
        const { findArticle } = await import('/ext/article.js');
        return findArticle(document).blocks.map(el => el.textContent.trim());
    });
    assert.ok(extracted.some(t => t.includes('Rainy Night Report')));
    assert.ok(extracted.some(t => t.includes('First paragraph')));
    assert.ok(!extracted.some(t => /umbrellas|Related story|Reader comment|Hidden text|Screen reader/u.test(t)));

    const audioData = silence(350);
    await page.evaluate(async audioB64 => {
        const { createPlayer } = await import('/ext/player.js');
        const mem = {};
        const storage = { get: (k, d) => (k in mem ? mem[k] : d), set: (k, v) => { mem[k] = v; } };
        const speech = {
            voices: async () => [{ name: 'en-US-AvaNeural', locale: 'en-US' }],
            create: (_voice, signal) => {
                let player = null, timer = 0, paused = false;
                signal.addEventListener('abort', () => { clearInterval(timer); player?.pause(); }, { once: true });
                return {
                    prepare: text => text,
                    async say(text, { onword, speed }) {
                        const words = [...text.matchAll(/\S+/gu)].map((m, i) => [m.index, i * 20]);
                        const bytes = Uint8Array.from(atob(audioB64), c => c.charCodeAt(0));
                        const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
                        player = new Audio(url);
                        player.playbackRate = speed;
                        let next = 0;
                        timer = setInterval(() => {
                            if (paused) return;
                            while (next < words.length && words[next][1] <= player.currentTime * 1000 + 30) onword(words[next++][0]);
                        }, 20);
                        await new Promise(resolve => { player.onended = resolve; signal.addEventListener('abort', resolve, { once: true }); player.play().catch(resolve); });
                        clearInterval(timer); URL.revokeObjectURL(url);
                    },
                    pause() { paused = true; player?.pause(); },
                    resume() { paused = false; player?.play().catch(() => {}); },
                    setSpeed(s) { if (player) player.playbackRate = s; return true; }
                };
            }
        };
        window.runExt = createPlayer({ storage, speech });
        await window.runExt('toggle');
    }, audioData);

    await page.waitForFunction(() => CSS.highlights.has('word') && document.querySelector('reader-speech'));
    const toolbarState = await page.evaluate(() => {
        const shadow = document.querySelector('reader-speech').shadowRoot;
        const speedOpts = [...shadow.querySelector('.speed').options].filter(o => !o.hidden).map(o => o.value);
        return { boxVisible: shadow.querySelector('.box').style.display, speedOpts };
    });
    assert.equal(toolbarState.boxVisible, 'block');
    assert.equal(toolbarState.speedOpts[0], '0.5', 'speed starts at 0.5x');
    assert.ok(toolbarState.speedOpts.includes('1.1') && toolbarState.speedOpts.includes('2.3'), 'speed uses 0.1x increments');
    assert.equal(toolbarState.speedOpts.at(-1), '4', 'API voice allows playbackRate speeds up to 4x');

    // Step to next paragraph and verify highlight advances, then stop and verify clean DOM removal.
    await page.evaluate(() => document.querySelector('reader-speech').shadowRoot.querySelector('.next').click());
    await page.waitForFunction(() => {
        const word = [...(CSS.highlights.get('word') || [])][0];
        return word && document.getElementById('p1').contains(word.startContainer);
    });
    await page.evaluate(() => window.runExt('stop'));
    assert.equal(await page.evaluate(() => document.querySelector('reader-speech')), null);
    assert.equal(await page.evaluate(() => CSS.highlights.has('word')), false);
    assert.deepEqual(problems, []);
});

test('extension actively watches dynamic HTML pages: in-place updates, innerHTML re-renders, streaming chat feeds, and SPA/scroll URL changes', { skip }, async t => {
    const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Canlı Dinamik Test</title>
<style>body{margin:0;font:16px/1.6 sans-serif}main{max-width:720px;margin:20px auto}.chat{height:160px;overflow-y:auto;border:1px solid #ccc;padding:8px}</style>
</head><body>
<div id="clock">12:00:00</div>
<main id="stage">
  <article id="story">
    <h1>Canlı Yayın Özeti</h1>
    <p id="live">Birinci duyuru: sistem hazır durumda.</p>
    <p id="static-note">Bu sabit açıklama metni değişmediği sürece tekrar okunmamalıdır.</p>
    <div id="list"><p>Madde bir zaten okundu.</p><p>Madde iki zaten okundu.</p></div>
  </article>
</main>
<aside>
  <div id="chat" class="chat" role="log">
    <live-chat-msg>Ali: Yayın başladı!</live-chat-msg>
    <live-chat-msg>Ece: Hoş geldiniz!</live-chat-msg>
  </div>
</aside>
</body></html>`;

    const archive = openZip(await buildExtensionZipAsync());
    const server = http.createServer((req, res) => {
        const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
        if (urlPath === '/' || urlPath.startsWith('/chapter-')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
        const zipEntry = urlPath.startsWith('/ext/') ? `reader-extension/${urlPath.slice('/ext/'.length)}` : null;
        if (!zipEntry || !archive.has(zipEntry)) { res.writeHead(404); res.end(); return; }
        const type = urlPath.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
        res.writeHead(200, { 'Content-Type': type });
        res.end(archive.read(zipEntry));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const browser = await puppeteer.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
    t.after(() => browser.close());

    const page = await browser.newPage(), problems = [];
    page.on('pageerror', err => problems.push(String(err)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);

    const audioData = silence(80);
    await page.evaluate(async audioB64 => {
        const { createPlayer } = await import('/ext/player.js');
        const spoken = window.__spoken = [];
        const mem = { 'voice.liveWatch': true };
        const storage = { get: (k, d) => (k in mem ? mem[k] : d), set: (k, v) => { mem[k] = v; } };
        const speech = {
            voices: async () => [{ name: 'tr-TR-AhmetNeural', locale: 'tr-TR' }],
            create: (_voice, signal) => ({
                prepare: async text => text,
                async say(prepared, { onword }) {
                    const text = await prepared;
                    spoken.push(text.trim());
                    onword(0);
                    await new Promise(resolve => {
                        const timer = setTimeout(resolve, 60);
                        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
                    });
                },
                pause() {}, resume() {}, setSpeed() { return true; }
            })
        };
        // Fast numeric clock ticking every 80ms must never interrupt speech.
        let ticks = 0;
        window.__clock = setInterval(() => { document.getElementById('clock').textContent = `12:00:${String(++ticks).padStart(2, '0')}`; }, 80);
        window.runExt = createPlayer({ storage, speech, idleMs: 400, debounceMs: 60 });
        await window.runExt('toggle');
    }, audioData);

    // Wait for initial article read to settle.
    await page.waitForFunction(() => window.__spoken.some(s => s.includes('Madde iki zaten okundu')));
    const initialCount = await page.evaluate(() => window.__spoken.length);

    // 1) In-place text replacement (shorter text) + returning back to original text on a later tick.
    await page.evaluate(() => { document.getElementById('live').textContent = 'İkinci kısa duyuru.'; });
    await page.waitForFunction(n => window.__spoken.length > n && window.__spoken.slice(n).some(s => s.includes('İkinci kısa duyuru')), {}, initialCount);
    const afterUpdate1 = await page.evaluate(() => window.__spoken.slice());
    assert.ok(!afterUpdate1.slice(initialCount).some(s => s.includes('sabit açıklama')), 'unchanged sibling text is never re-read');
    assert.ok(!afterUpdate1.some(s => /12:00:\d\d/u.test(s)), 'numeric clock ticks are never spoken');

    // Return to previous message after changing -> must be spoken again because it changed back.
    const beforeReturn = afterUpdate1.length;
    await page.evaluate(() => { document.getElementById('live').textContent = 'Birinci duyuru: sistem hazır durumda.'; });
    await page.waitForFunction(n => window.__spoken.length > n && window.__spoken.slice(n).some(s => s.includes('Birinci duyuru')), {}, beforeReturn);

    // 2) innerHTML list re-render with 2 unchanged items + 1 new item -> only the new item is spoken.
    const beforeRerender = await page.evaluate(() => window.__spoken.length);
    await page.evaluate(() => {
        document.getElementById('list').innerHTML = '<p>Madde bir zaten okundu.</p><p>Madde iki zaten okundu.</p><p>Üçüncü yeni madde eklendi.</p>';
    });
    await page.waitForFunction(n => window.__spoken.length > n && window.__spoken.slice(n).some(s => s.includes('Üçüncü yeni madde')), {}, beforeRerender);
    const rerenderSpoken = await page.evaluate(n => window.__spoken.slice(n), beforeRerender);
    assert.ok(!rerenderSpoken.some(s => s.includes('Madde bir') || s.includes('Madde iki')), 'unchanged re-rendered siblings are deduplicated');

    // 3) Scroll-driven URL change (replaceState) + appended new section -> continues without restarting.
    const beforeScroll = await page.evaluate(() => window.__spoken.length);
    await page.evaluate(() => {
        history.replaceState(null, '', '/chapter-2');
        const p = document.createElement('p');
        p.textContent = 'İkinci bölüm aşağı kaydırınca yüklendi.';
        document.getElementById('story').append(p);
    });
    await page.waitForFunction(n => window.__spoken.length > n && window.__spoken.slice(n).some(s => s.includes('İkinci bölüm aşağı kaydırınca')), {}, beforeScroll);

    // 4) Full SPA route swap (pushState + replacing <article>) -> resets and reads new view cleanly.
    const beforeSpa = await page.evaluate(() => window.__spoken.length);
    await page.evaluate(() => {
        history.pushState(null, '', '/chapter-3');
        document.getElementById('stage').innerHTML = '<article><h1>Üçüncü Bölüm</h1><p>Yeni SPA sayfasının gövde metni burada başlar ve yeterince uzundur.</p></article>';
    });
    await page.waitForFunction(n => window.__spoken.length > n && window.__spoken.slice(n).some(s => s.includes('Yeni SPA sayfasının')), {}, beforeSpa);

    // 5) Streaming chat feed (Twitch / YouTube style custom elements, short messages, top pruning):
    // Select one chat message and start reading -> locks onto #chat feed and reads incoming messages.
    await page.evaluate(() => {
        window.runExt('stop');
        window.__spoken.length = 0;
        const firstMsg = document.querySelector('#chat live-chat-msg');
        const range = document.createRange();
        range.selectNodeContents(firstMsg);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return window.runExt('start');
    });
    await page.waitForFunction(() => window.__spoken.some(s => s.includes('Hoş geldiniz')));
    const beforeChat = await page.evaluate(() => window.__spoken.length);
    await page.evaluate(() => {
        const chat = document.getElementById('chat');
        chat.firstElementChild.remove(); // simulate Twitch/YouTube scrollback pruning
        const m1 = document.createElement('live-chat-msg'); m1.textContent = 'Mert: Harika hamle!';
        const m2 = document.createElement('live-chat-msg'); m2.textContent = 'Can: GG!';
        chat.append(m1, m2);
    });
    await page.waitForFunction(n => window.__spoken.length > n && window.__spoken.slice(n).join(' ').includes('Can: GG!'), {}, beforeChat);
    const chatSpoken = await page.evaluate(n => window.__spoken.slice(n).join(' '), beforeChat);
    assert.match(chatSpoken, /Mert: Harika hamle!/u);
    assert.match(chatSpoken, /Can: GG!/u);

    // Clean stop and verify live-watch button state & zero page errors.
    const watchPressed = await page.evaluate(() => document.querySelector('reader-speech').shadowRoot.querySelector('.watch').getAttribute('aria-pressed'));
    assert.equal(watchPressed, 'true');

    // 6) Same-origin iframe live chat (YouTube #chatframe style): selecting inside an iframe observes & highlights inside that iframe.
    await page.evaluate(() => {
        window.runExt('stop');
        window.__spoken.length = 0;
        const iframe = document.createElement('iframe');
        iframe.id = 'chatframe';
        iframe.style.cssText = 'width:320px;height:180px;border:1px solid #999';
        iframe.srcdoc = '<!doctype html><html><body><div id="items" role="log"><yt-msg>Zeynep: İframe sohbet başladı.</yt-msg><yt-msg>Emre: Selamlar!</yt-msg></div></body></html>';
        document.body.append(iframe);
    });
    await page.waitForFunction(() => Boolean(document.getElementById('chatframe')?.contentDocument?.querySelector('yt-msg')));
    await page.evaluate(() => {
        const fDoc = document.getElementById('chatframe').contentDocument;
        const msg = fDoc.querySelector('yt-msg');
        const range = fDoc.createRange();
        range.selectNodeContents(msg);
        const sel = fDoc.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return window.runExt('start');
    });
    await page.waitForFunction(() => window.__spoken.some(s => s.includes('Selamlar')));
    const beforeIframePush = await page.evaluate(() => window.__spoken.length);
    await page.evaluate(() => {
        const fDoc = document.getElementById('chatframe').contentDocument;
        const m = fDoc.createElement('yt-msg');
        m.textContent = 'Deniz: İframe yeni mesaj geldi!';
        fDoc.getElementById('items').append(m);
    });
    await page.waitForFunction(n => window.__spoken.length > n && window.__spoken.slice(n).join(' ').includes('İframe yeni mesaj'), {}, beforeIframePush);
    const iframeHasHighlight = await page.evaluate(() => document.getElementById('chatframe').contentWindow.CSS.highlights.has('word'));
    assert.equal(iframeHasHighlight, true, 'word highlight renders inside same-origin iframe');

    await page.evaluate(() => { clearInterval(window.__clock); window.runExt('stop'); });
    assert.equal(await page.evaluate(() => document.querySelector('reader-speech')), null);
    assert.deepEqual(problems, []);
});

test('speech-bridge tracks AHEAD=4 prepare promises cleanly and speech.js cache accommodates parallel prefetches', async t => {
    const tmp = unpack(t, await buildExtensionZipAsync());
    const speechSrc = fs.readFileSync(path.join(tmp, 'speech.js'), 'utf8');
    const maxPrefetch = Number(/const MAX_PREFETCH = (\d+)/u.exec(speechSrc)?.[1]);
    assert.ok(maxPrefetch >= 6, `MAX_PREFETCH (${maxPrefetch}) must exceed AHEAD + 1 so stretch #1 is not evicted before playback`);

    // Mock chrome.runtime to verify speech-bridge prepare() returns a Promise resolved by { op: 'prepared' } and rejects cleanly on error.
    const prevChrome = globalThis.chrome;
    t.after(() => { globalThis.chrome = prevChrome; });
    const sent = [], listeners = [];
    globalThis.chrome = {
        runtime: {
            sendMessage: async () => ({ ok: true }),
            connect: () => ({
                postMessage: msg => {
                    sent.push(msg);
                    if (msg.op === 'prepare') {
                        queueMicrotask(() => {
                            const fail = msg.text === 'FAIL';
                            for (const fn of listeners) fn({ op: 'prepared', id: msg.id, ...(fail ? { error: 'transient' } : {}) });
                        });
                    }
                },
                onMessage: { addListener: fn => listeners.push(fn) },
                onDisconnect: { addListener: () => {} }
            })
        }
    };
    const { createSpeechBridge } = await import(pathToFileURL(path.join(tmp, 'speech-bridge.js')).href);
    const bridge = createSpeechBridge();
    const ac = new AbortController();
    const engine = bridge.create('tr-TR-AhmetNeural', ac.signal);
    const ok = await engine.prepare('Merhaba');
    assert.deepEqual(ok, { key: 'tr-TR-AhmetNeural\nMerhaba', text: 'Merhaba' });
    await assert.rejects(() => engine.prepare('FAIL'), /transient/u);
    assert.equal(sent.filter(m => m.op === 'prepare').length, 2);
});

test('a page asks the extension for its voice, and the server once the extension fails', { skip }, async t => {
    const asked = [];
    let archive = null;
    const server = http.createServer(async (req, res) => {
        if (req.method === 'POST') {
            let body = '';
            for await (const part of req) body += part;
            asked.push(JSON.parse(body).text);
            res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"audio":"AA==","words":[]}'); return;
        }
        const name = `reader-extension${req.url}`;
        res.writeHead(200, { 'Content-Type': req.url.endsWith('.js') ? 'text/javascript' : 'text/html' });
        res.end(archive.has(name) ? archive.read(name) : '<!doctype html>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const host = `127.0.0.1:${server.address().port}`, bytes = await buildExtensionZipAsync(host), folder = unpack(t, bytes);
    archive = openZip(bytes);
    const browser = await puppeteer.launch({ args: ['--no-sandbox'], enableExtensions: [folder] });
    t.after(() => browser.close());
    await browser.waitForTarget(target => target.type() === 'service_worker');
    const page = await browser.newPage(), said = [];
    page.on('console', message => said.push(message.text()));
    await page.goto(`http://${host}/`);
    // Nothing to say in it: the extension refuses before it asks Microsoft, so the test stays on this computer.
    const sound = await page.evaluate(async () => (await import('/core/voice.js')).soundOf('\u0007', 'en-US-AvaNeural'));
    assert.deepEqual(sound, { audio: 'AA==', words: [] });
    assert.deepEqual(asked, ['\u0007']);
    assert.ok(said.some(text => text.startsWith('The server asks for the voice:') && !/undefined|Receiving end/u.test(text)), said.join());
});

test('edge-aloud redirects Edge default start to reader place, follows spoken word, and saves position', { skip }, async t => {
    const server = await startServer(t), browser = await puppeteer.launch({ args: ['--no-sandbox'] }), page = await browser.newPage();
    t.after(() => browser.close());
    await page.setViewport({ width: 1000, height: 800 });
    const book = (await server.call('POST', '/books?name=edge.epub', makeEpub({ chapters: 1, paragraphs: 50 }))).json;
    await page.goto(`${server.site}/book/${book.id}`);
    await page.waitForFunction(() => document.querySelector('.view') && !document.querySelector('.waiting'));

    // Scroll down to around paragraph 25 and mount watchEdgeAloud on the reader state.
    await page.$eval('.view', v => { v.scrollTop = 1800; });
    await new Promise(resolve => setTimeout(resolve, 200));
    const startScroll = await page.$eval('.view', v => v.scrollTop);
    assert.ok(startScroll >= 1700);

    // Serve reader-core and its frontend/src imports from disk without adding test-only routes to the server.
    const allowedRoots = [path.join(rootDir, 'reader-core'), path.join(rootDir, 'frontend', 'src')];
    await page.setRequestInterception(true);
    page.on('request', request => {
        const url = new URL(request.url());
        if (url.origin === server.site && /^\/(?:reader-core|frontend\/src)\//u.test(url.pathname)) {
            const file = path.resolve(rootDir, `.${url.pathname}`);
            if (allowedRoots.some(root => file.startsWith(root + path.sep)) && fs.existsSync(file) && fs.statSync(file).isFile()) {
                request.respond({ status: 200, contentType: 'text/javascript; charset=utf-8', body: fs.readFileSync(file) });
                return;
            }
        }
        request.continue();
    });

    const redirectedText = await page.evaluate(async () => {
        const { watchEdgeAloud } = await import('/reader-core/edge-aloud.js');
        const { BookView } = await import('/reader-core/view.js');
        const text = document.querySelector('.text'), screen = document.querySelector('.view');
        const view = new BookView(screen, text);
        view.fill([...text.querySelectorAll('p, h1, h2, h3, h4, h5, h6')], { pdf: false });
        const saved = [];
        window.__edgeSaved = saved;
        const reader = {
            ready: true,
            text,
            view,
            place: view.here(),
            tell(place) { saved.push(place); }
        };
        watchEdgeAloud(reader);

        // Simulate Edge starting at the very first heading (default start off-screen above).
        const h1 = text.querySelector('h1');
        const span = document.createElement('span');
        span.className = 'msreadout-word-highlight';
        span.textContent = h1.firstChild.data;
        h1.replaceChild(span, h1.firstChild);
        screen.scrollTop = 0; // simulate Edge scrolling to top

        await new Promise(resolve => setTimeout(resolve, 50));
        return { scrollAfter: screen.scrollTop, selected: getSelection().toString() };
    });

    assert.ok(redirectedText.scrollAfter >= 1700, 'scroll position is restored after Edge default jump');
    assert.ok(redirectedText.selected.length > 0, 'a visible word at the reader place is selected for Edge');

    // Now simulate Edge advancing to paragraph 45 far below the viewport.
    const followed = await page.evaluate(async () => {
        document.querySelectorAll('.msreadout-word-highlight').forEach(el => el.replaceWith(document.createTextNode(el.textContent)));
        const p45 = [...document.querySelectorAll('.text p')].find(p => p.textContent.startsWith('1.45'));
        const span = document.createElement('span');
        span.className = 'msreadout-word-highlight';
        span.textContent = '1.45';
        p45.prepend(span);
        await new Promise(resolve => setTimeout(resolve, 50));
        const view = document.querySelector('.view');
        const rect = span.getBoundingClientRect(), box = view.getBoundingClientRect();
        return {
            inView: rect.top >= box.top && rect.bottom <= box.bottom,
            lastSaved: window.__edgeSaved.at(-1)
        };
    });
    assert.ok(followed.inView, 'view scrolled to keep spoken word on screen');
    assert.ok(followed.lastSaved?.block, 'reading position was recorded');
});

test('edge-aloud shows the hidden PDF leaf in single mode when Edge moves there and restores it on restart', { skip }, async t => {
    const pages = Array.from({ length: 4 }, (_, p) => [
        [`Page ${p + 1}`, 60, 540, 18],
        ...Array.from({ length: 12 }, (_, i) => [`${p + 1}-${i + 1} The lamp stood by the window and the rain went on.`, 60, 510 - i * 24])
    ]);
    const server = await startServer(t), browser = await puppeteer.launch({ args: ['--no-sandbox'] }), page = await browser.newPage();
    t.after(() => browser.close());
    await page.setViewport({ width: 1000, height: 800 });
    const book = (await server.call('POST', '/books?name=single-edge.pdf', makePdf(pages))).json;
    await page.goto(`${server.site}/book/${book.id}`);
    await page.waitForFunction(() => document.querySelector('.view') && !document.querySelector('.waiting'));

    // Enter PDF single-page mode (settings.mode === 'paged' on a PDF).
    await page.$eval('[aria-label="Ayarlar"]', el => el.click());
    await page.evaluate(() => document.querySelector('[data-mode="paged"]').click());
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'single' && document.querySelectorAll('.leaf.shown-leaf').length === 1);

    const moved = await page.evaluate(async () => {
        const leaves = [...document.querySelectorAll('.text .leaf')];
        const before = leaves.findIndex(leaf => leaf.classList.contains('shown-leaf'));
        const wrap = target => {
            document.querySelectorAll('.msreadout-word-highlight').forEach(el => el.replaceWith(document.createTextNode(el.textContent)));
            const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
            let textNode = null, match = null;
            while ((textNode = walker.nextNode())) {
                match = /\S+/u.exec(textNode.data);
                if (match) break;
            }
            const word = textNode.splitText(match.index);
            word.splitText(match[0].length);
            const span = document.createElement('span');
            span.className = 'msreadout-word-highlight';
            span.textContent = word.data;
            word.replaceWith(span);
            return span;
        };

        // First highlight starts on the visible first leaf so Edge is accepted as reading from here.
        wrap(leaves[0].querySelector('[data-page]'));
        await new Promise(resolve => setTimeout(resolve, 60));

        // Now move Edge's highlight into the hidden third leaf.
        const hiddenBlock = [...leaves[2].querySelectorAll('[data-page]')].find(el => el.textContent.includes('3-10'));
        const span = wrap(hiddenBlock);
        await new Promise(resolve => setTimeout(resolve, 80));
        const view = document.querySelector('.view'), rect = span.getBoundingClientRect(), box = view.getBoundingClientRect();
        return {
            before,
            shownIndex: leaves.findIndex(leaf => leaf.classList.contains('shown-leaf')),
            shownCount: leaves.filter(leaf => leaf.classList.contains('shown-leaf')).length,
            leafVisible: leaves[2].offsetHeight > 0,
            inView: rect.top >= box.top && rect.bottom <= box.bottom,
            where: document.querySelector('.where').textContent
        };
    });

    assert.equal(moved.before, 0);
    assert.equal(moved.shownIndex, 2, 'hidden PDF leaf becomes the shown leaf');
    assert.equal(moved.shownCount, 1, 'only the active leaf stays shown');
    assert.ok(moved.leafVisible, 'switched leaf is rendered');
    assert.ok(moved.inView, 'spoken word on the newly shown leaf is scrolled into view');
    assert.match(moved.where, /3 \/ 4/u, 'reader location updates to the spoken page');

    // Simulate Edge restarting at the first block of page 1 while the reader is on page 3.
    const restarted = await page.evaluate(async () => {
        const leaves = [...document.querySelectorAll('.text .leaf')];
        document.querySelectorAll('.msreadout-word-highlight').forEach(el => el.replaceWith(document.createTextNode(el.textContent)));
        const firstBlock = leaves[0].querySelector('[data-page]');
        firstBlock.normalize();
        const walker = document.createTreeWalker(firstBlock, NodeFilter.SHOW_TEXT);
        let textNode = null, match = null;
        while ((textNode = walker.nextNode())) {
            match = /\S+/u.exec(textNode.data);
            if (match) break;
        }
        const word = textNode.splitText(match.index);
        word.splitText(match[0].length);
        const span = document.createElement('span');
        span.className = 'msreadout-word-highlight';
        span.textContent = word.data;
        word.replaceWith(span);
        document.querySelector('.view').scrollTop = 0;
        await new Promise(resolve => setTimeout(resolve, 80));
        return {
            shownIndex: leaves.findIndex(leaf => leaf.classList.contains('shown-leaf')),
            selected: getSelection().toString()
        };
    });
    assert.equal(restarted.shownIndex, 2, 'reader stays on page 3 after Edge default restart');
    assert.ok(restarted.selected.length > 0, 'a visible word on page 3 is selected for Edge');
});
