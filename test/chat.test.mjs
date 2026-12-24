import test from 'node:test';
import assert from 'node:assert/strict';
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai';
import { bookText } from '../ai/texts.mjs';
import { fauxAccounts, startServer, makeEpub, makePdf } from './helpers.mjs';

/** A server whose model says what the test tells it to. */
async function withModel(t) {
    const { accounts, model } = await fauxAccounts(t);
    const server = await startServer(t, { accounts }), options = { provider: model.provider.id, model: 'm' };
    const listen = async id => (await (await fetch(`${server.site}/api/chats/${id}/turn`)).text()).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    const ask = async (question, more = {}) => { const { status, bytes } = await server.call('POST', '/chats', { question, options, ...more }), events = bytes.toString().trim().split('\n').map(line => JSON.parse(line)); assert.equal(status, 201, String(bytes)); return { chat: events[0].chat, events }; };
    return { ...server, model, options, ask, listen };
}
const textOf = message => message.content.map(part => part.text || '').join('');

test('a model looks into the books, cites them, changes data, and the change is undone', async t => {
    const { call, model, ask, store } = await withModel(t), { json: book } = await call('POST', '/books?name=x.epub', makeEpub());
    let asked = '', found = '';
    model.setResponses([
        context => { asked = textOf(context.messages.at(-1)); return fauxAssistantMessage(fauxToolCall('bash', { command: "grep -n '2.30 ' books/*.txt; cat guide.md" })); },
        context => { found = textOf(context.messages.at(-1)); return fauxAssistantMessage(fauxToolCall('bash', { command: `sql "UPDATE books SET to_read = 1, title = 'Fener'"` })); },
        () => fauxAssistantMessage(fauxText(`Yağmur [B1:${/(\d+):2\.30/u.exec(found)[1]}, B1:1]. Yok: [B9:9]`))
    ]);
    const { chat, events } = await ask('Hava nasıl?', { book: book.id, view: { section: 1, text: '2.30 The lamp', selected: 'lamp' } });
    assert.match(asked, /"Lamba", books\/B1\.txt, line \d\d[\s\S]*marked these words: "lamp"[\s\S]*Hava nasıl\?$/u);
    assert.match(found, /B1\.txt: Lamba \| id book_[\s\S]*notes/u);
    const { message } = events.findLast(event => event.message);
    assert.match(message.text, /^Yağmur \[B1:\d+\]\[B1:1\]/u);
    assert.deepEqual(message.sources.map(({ book: id, section, where }) => [id, section, where]), [[book.id, 1, 'Chapter 2'], [book.id, 0, 'Chapter 1']]);
    assert.match(message.sources[0].quote, /^2\.30 The lamp/u);
    assert.deepEqual([store.book(book.id).to_read, store.book(book.id).title], [1, 'Fener']);
    assert.equal((await call('GET', `/chats/${chat.id}`)).json.messages[1].changed, true);
    assert.equal((await call('POST', `/undo/${message.id}`)).json.changes, 1);
    assert.equal(store.book(book.id).title, 'Lamba');
    assert.equal((await call('GET', `/chats/${chat.id}`)).json.messages[1].changed, false);
});
test('a chat goes on with what was said, also one that came from the old app', async t => {
    const { call, model, ask, store, options } = await withModel(t), seen = [];
    const reply = text => context => { seen.push(context.messages.filter(({ role }) => role !== 'system').map(textOf)); return fauxAssistantMessage(text); };
    model.setResponses([reply('Bir'), reply('İki'), reply('Üç')]);
    const { chat } = await ask('a');
    await ask('b', { chat: chat.id });
    assert.deepEqual([seen[1].length, seen[1][1]], [3, 'Bir']);
    store.keepChat({ id: 'eski', title: 'Eski', book: null, options }); store.addMessage({ id: '1', chat: 'eski', role: 'user', text: 'soru', created: 1 }); store.addMessage({ id: '2', chat: 'eski', role: 'assistant', text: 'yanıt', created: 2 });
    await ask('c', { chat: 'eski' });
    assert.deepEqual(seen[2].slice(0, 2), ['soru', 'yanıt']);
    assert.deepEqual((await call('GET', '/chats/eski')).json.messages.map(({ text }) => text), ['soru', 'yanıt', 'c', 'Üç']);
    assert.equal((await call('DELETE', `/chats/${chat.id}`)).status, 200);
    assert.deepEqual((await call('GET', '/chats')).json.map(({ id }) => id), ['eski']);
});
test('an answer is stopped, a failure is told in plain words, and a wrong request is refused', async t => {
    const { call, model, ask, listen, options } = await withModel(t);
    model.setResponses([fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'usage_limit reached' }), fauxAssistantMessage(fauxToolCall('bash', { command: 'sleep 15' }))]);
    assert.match((await ask('a')).events.at(-1).error, /^Deneme hesabının kotası doldu/u);
    const started = Date.now(), first = ask('b');
    while (!(await call('GET', '/chats')).json.length || !(await call('GET', `/chats/${(await call('GET', '/chats')).json[0].id}`)).json.running) await new Promise(resolve => setTimeout(resolve, 20));
    const [chat] = (await call('GET', '/chats')).json, end = listen(chat.id);   // a page that opens the chat again hears it too
    assert.equal((await call('POST', '/chats', { question: 'c', options, chat: chat.id })).status, 409);
    setTimeout(() => call('DELETE', `/chats/${chat.id}/turn`), 500);
    assert.deepEqual(await end, (await first).events);
    assert.equal((await end).some(event => event.error), false);
    assert.ok(Date.now() - started < 8000);
    assert.equal((await call('POST', '/chats', { question: 'c', options: { ...options, provider: 'none' } })).status, 409);
    assert.equal((await call('POST', '/chats', { question: ' ', options })).status, 400);
});
test('a PDF becomes lines under its pages, with formulas as they are written', async t => {
    const { call } = await startServer(t), { json: book } = await call('POST', '/books?name=x.pdf', makePdf([[['First page here.', 60, 480]], [['Second page here.', 60, 480]]]));
    assert.equal(bookText((await call('GET', `/books/${book.id}/content`)).json), '=== page 1 ===\nFirst page here.\n=== page 2 ===\nSecond page here.');
    assert.equal(bookText({ format: 'epub', contents: [], chapters: [{ xhtml: '<head><title>x</title></head><p>If <math><semantics><mi>x</mi><annotation encoding="t">x &lt; 1</annotation></semantics></math>\n then&#8217;s</p>' }] }), '=== chapter 1 ===\nIf $x < 1$ then’s');
});
