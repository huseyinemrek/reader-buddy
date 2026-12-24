import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fauxAssistantMessage, fauxText } from '@earendil-works/pi-ai';
import { Calls, MARK } from '../ai/calls.mjs';
import { createCallsController } from '../server/controllers/calls.mjs';
import { fauxAccounts } from './helpers.mjs';

test('Calls records named sessions, detects cut files, streams follow, asks follow-up, and sweeps old/large files', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-calls-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const { accounts, model } = await fauxAccounts(t);
    const calls = new Calls({ folder: dir, accounts });

    // Unnamed call leaves no file on disk.
    const anon = await calls.begin({ provider: model.provider.id, model: 'm' });
    assert.equal(anon.id, null);
    anon.end();
    assert.equal(fs.readdirSync(dir).length, 0);

    // Named call persists, tracks usage, and closes cleanly.
    const named = await calls.begin({ label: '[Lamba · Okuma 1/2]', provider: model.provider.id, model: 'm', bookId: 'b1' });
    const userMsg = { role: 'user', content: 'Özetle', timestamp: 1000 };
    const assistantMsg = { role: 'assistant', content: [{ type: 'text', text: 'Kısa özet.' }], timestamp: 1001, api: model.provider.id, provider: model.provider.id, model: 'm', stopReason: 'stop', usage: { input: 50, output: 12, cacheRead: 5, cacheWrite: 0, totalTokens: 67, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
    named.manager.appendMessage(userMsg);
    named.observe({ type: 'message_start', message: userMsg });
    named.manager.appendMessage(assistantMsg);
    named.observe({ type: 'message_start', message: assistantMsg });
    named.observe({ type: 'message_end', message: assistantMsg });
    named.end();

    const listed = await calls.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].status, 'done');
    assert.equal(listed[0].label, 'Lamba · Okuma 1/2');
    assert.equal(listed[0].modelName, 'M');
    assert.deepEqual(listed[0].usage, { input: 50, output: 12, cacheRead: 5, cacheWrite: 0 });

    // Follow streams initial call, turns, and end.
    const events = [];
    for await (const ev of calls.follow(named.id)) events.push(ev);
    assert.equal(events[0].call.id, named.id);
    assert.equal(events.at(-1).call.status, 'done');
    assert.ok(events.some(e => e.is?.text === 'Kısa özet.'));

    // Follow-up ask continues the same session.
    model.setResponses([() => fauxAssistantMessage(fauxText('Ek yanıt.'))]);
    const asked = await calls.ask(named.id, 'Biraz daha aç');
    assert.equal(asked.id, named.id);
    for await (const _ of calls.follow(named.id)) { /* wait for completion */ }
    const reopened = await calls.open(named.id);
    assert.equal(reopened.status, 'done');
    assert.equal(reopened.turns.at(-1).text, 'Ek yanıt.');

    // Interrupted file without closing MARK shows as 'cut'.
    const cutFile = path.join(dir, '2026-01-01T00-00-00-000Z_cut-id.jsonl');
    fs.writeFileSync(cutFile, [
        JSON.stringify({ type: 'session', version: 3, id: 'cut-id', timestamp: '2026-01-01T00:00:00.000Z', cwd: dir }),
        JSON.stringify({ type: 'session_info', id: 'i1', parentId: null, timestamp: '2026-01-01T00:00:00.000Z', name: 'Halfway' }),
        JSON.stringify({ type: 'custom', id: 'c1', parentId: 'i1', timestamp: '2026-01-01T00:00:00.000Z', customType: MARK, data: { provider: model.provider.id, model: 'm', bookId: 'b2' } })
    ].join('\n') + '\n');
    const cutOpened = await calls.open('cut-id');
    assert.equal(cutOpened.status, 'cut');

    // Sweep removes files older than 30 days and keeps newest within byte limit.
    const oldTime = new Date(Date.now() - 35 * 86_400_000);
    fs.utimesSync(cutFile, oldTime, oldTime);
    assert.equal(await calls.sweep(Date.now(), { force: true }), 1);
    assert.equal(await calls.open('cut-id'), null);

    // forgetBook deletes book calls.
    await calls.forgetBook('b1');
    assert.equal((await calls.list()).length, 0);
});

test('callsController validates inputs and returns expected responses', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-calls-route-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const { accounts, model } = await fauxAccounts(t);
    const calls = new Calls({ folder: dir, accounts });
    const controller = createCallsController();
    const jsonRequest = (payload, params = {}) => Object.assign(
        Readable.from([Buffer.from(JSON.stringify(payload))]),
        { library: { calls }, params, headers: { 'x-language': 'tr' } }
    );

    const listRes = await controller.list({ library: { calls } });
    assert.deepEqual(listRes.json.calls, []);
    await assert.rejects(controller.follow({ library: { calls }, params: { id: 'missing' } }), err => err.status === 404);
    await assert.rejects(controller.ask(jsonRequest({ text: '   ' }, { id: 'missing' })), err => err.status === 400);

    const c = await calls.begin({ label: 'Test', provider: model.provider.id, model: 'm' });
    c.manager.appendMessage({ role: 'user', content: 'Başlangıç', timestamp: 1000 });
    c.end();
    model.setResponses([() => fauxAssistantMessage(fauxText('Tamam'))]);
    const askRes = await controller.ask(jsonRequest({ text: 'Devam et' }, { id: c.id }));
    assert.equal(askRes.status, 202);
    assert.equal(askRes.json.id, c.id);
    for await (const _ of calls.follow(c.id)) { /* wait */ }
});
