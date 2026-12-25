import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Accounts } from '../ai/accounts.mjs';
import { extractLoginUrl, parseIdentity, turnsOfPrompt } from '../ai/gemini-pro.mjs';
import { paint } from '../ai/painting.mjs';
import { ask, ModelTrouble } from '../ai/session.mjs';

const { Type } = await import('typebox');

function makeFakeAgy(t, behavior = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-fake-agy-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const script = path.join(dir, 'agy.mjs');
    const stateFile = path.join(dir, 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ ...behavior }));
    fs.writeFileSync(script, `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
const args = process.argv.slice(2);
const home = process.env.HOME;
const linkedFile = path.join(home, 'fake-linked.txt');

if (args[0] === 'login' && args[1] === '--no-browser') {
    console.log('Open https://accounts.google.com/o/oauth2/auth?redirect_uri=https://antigravity.google/oauth-callback&state=abc');
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    const code = input.trim();
    if (state.failLogin || code === 'bad-code') { process.exit(1); }
    fs.writeFileSync(linkedFile, code.includes('second') ? 'second@example.com' : 'reader@example.com');
    process.exit(0);
}

if (args[0] === 'login' && args[1] === '--status') {
    if (!fs.existsSync(linkedFile)) process.exit(1);
    const email = fs.readFileSync(linkedFile, 'utf8').trim();
    console.log(\`Signed in as \${email} (Google OAuth)\`);
    process.exit(0);
}

if (args[0] === 'acp') {
    fs.writeFileSync(path.join(home, 'acp-env.json'), JSON.stringify({
        args, home, forceFile: process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE,
        hasAgent: args.includes('reader') && fs.existsSync(path.join(args[args.indexOf('--add-dir') + 1], '.agents', 'agents', 'reader.md'))
    }));
    const rl = readline.createInterface({ input: process.stdin });
    let bridge = null;
    const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n');
    rl.on('line', async line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') return send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        if (msg.method === 'session/new') {
            bridge = msg.params?.mcpServers?.[0] || null;
            return send({
                jsonrpc: '2.0', id: msg.id,
                result: {
                    sessionId: 'sess-1',
                    models: { currentModelId: 'gemini-4-neon', availableModels: [{ modelId: 'gemini-4-neon', name: 'Gemini 4 Neon' }] },
                    configOptions: [
                        { id: 'model', category: 'model', currentValue: 'gemini-4-neon', options: [{ value: 'gemini-4-neon', name: 'Gemini 4 Neon' }] },
                        { id: 'thought_level', category: 'thought_level', currentValue: 'low', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] }
                    ]
                }
            });
        }
        if (msg.method === 'session/load') {
            if (!fs.existsSync(path.join(home, '.gemini', 'antigravity-cli', 'brain', msg.params.sessionId))) return send({ jsonrpc: '2.0', id: msg.id, error: { message: 'unknown conversation' } });
            send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { text: 'what was said before' } } } });
            return send({ jsonrpc: '2.0', id: msg.id, result: {} });
        }
        if (msg.method === 'session/set_config_option' || msg.method === 'session/set_model' || msg.method === 'session/close') {
            return send({ jsonrpc: '2.0', id: msg.id, result: {} });
        }
        if (msg.method === 'session/prompt') {
            const text = (msg.params?.prompt || []).map(b => b.text || '').join('');
            if (text.includes('Quota mode')) {
                send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { text: 'Quota reached. Try again later.' } } } });
                return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
            }
            if (text.includes('image generation tool')) {
                const ask = name => new Promise(resolve => {
                    const wait = l => { const r = JSON.parse(l); if (r.id === name) { rl.off('line', wait); resolve(r.result.outcome.outcome); } };
                    rl.on('line', wait);
                    send({ jsonrpc: '2.0', id: name, method: 'session/request_permission', params: { sessionId: 'sess-1', toolCall: { name }, options: [{ kind: 'allow_once', optionId: 'once' }] } });
                });
                const folder = path.join(home, '.gemini', 'antigravity-cli', 'brain', 'sess-1'), file = path.join(folder, text.includes('blue') ? 'blue.png' : 'a b.png');
                const allowed = [await ask('run_command'), await ask('generate_image')].join(' ');
                fs.mkdirSync(folder, { recursive: true });
                fs.writeFileSync(file, allowed + (args.includes('--agent') ? ' agent' : '') + (text.includes('a green one') ? ' told' : ''));
                const link = text.includes('elsewhere') ? 'file:///etc/x.png' : pathToFileURL(file).href;
                send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { text: 'Here: ![x](' + link + ')' } } } });
                return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
            }
            if (text.includes('Use tool') && bridge) {
                const headers = { 'Content-Type': 'application/json', ...Object.fromEntries(bridge.headers.map(h => [h.name, h.value])) };
                const perm = await new Promise(resolve => {
                    const pid = 999;
                    const wait = l => { const r = JSON.parse(l); if (r.id === pid) { rl.off('line', wait); resolve(r.result); } };
                    rl.on('line', wait);
                    send({ jsonrpc: '2.0', id: pid, method: 'session/request_permission', params: { sessionId: 'sess-1', toolCall: { name: 'mcp_pi_echo' }, options: [{ kind: 'allow_once', optionId: 'ok' }] } });
                });
                const res = await fetch(bridge.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { word: perm.outcome?.outcome } } }) });
                const body = await res.json();
                send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { text: 'Tool said: ' + body.result.content[0].text } } } });
                return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5 } } });
            }
            send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { text: text.startsWith('[Part ') ? 'OK' : 'Hello from Pro' } } } });
            return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 12, outputTokens: 4 } } });
        }
    });
}
`, { mode: 0o755 });
    return { command: [process.execPath, script], stateFile };
}

test('extractLoginUrl, parseIdentity, and 150 KB turnsOfPrompt splitting', () => {
    assert.equal(extractLoginUrl('Go to https://accounts.google.com/o/oauth2/auth?redirect_uri=https://antigravity.google/oauth-callback&x=1'), 'https://accounts.google.com/o/oauth2/auth?redirect_uri=https://antigravity.google/oauth-callback&x=1');
    assert.equal(extractLoginUrl('https://user:pass@accounts.google.com/o/oauth2/auth?redirect_uri=https://antigravity.google/oauth-callback'), null);
    assert.equal(extractLoginUrl('https://evil.example/auth?redirect_uri=https://antigravity.google/oauth-callback'), null);
    assert.match(parseIdentity('Signed in as Reader@Example.com (Google OAuth)\n', '', 0), /^[0-9a-f]{64}$/u);
    assert.equal(parseIdentity('Not signed in', '', 1), null);

    const short = turnsOfPrompt([{ type: 'text', text: 'short text' }]);
    assert.equal(short.length, 1);
    const big = Array.from({ length: 4000 }, (_, i) => `Line ${i} with enough padding to exceed 150 KB easily.`).join('\n');
    const parts = turnsOfPrompt([{ type: 'text', text: big }]);
    assert.ok(parts.length >= 2);
    assert.match(parts[0][0].text, /Answer only: OK/u);
    assert.match(parts.at(-1)[0].text, /last one/u);
    const rejoined = parts.map(p => p.slice(1).map(b => b.text).join('')).join('');
    assert.equal(rejoined, big);
});

test('Google AI Pro login preserves previous link on failure and answers through Pi', async t => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-pro-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const { command } = makeFakeAgy(t);
    const accounts = new Accounts(home, { pro: { command, authCommand: command } });
    t.after(() => accounts.close());

    const first = accounts.login('google-ai-pro');
    const events = [];
    for await (const ev of first) {
        events.push(ev);
        if (ev.asks) first.answer('auth-code-1');
    }
    assert.ok(events.some(e => e.url?.includes('accounts.google.com')));
    assert.equal(events.at(-1).linked, true);

    const list1 = await accounts.list();
    const pro = list1.find(a => a.id === 'google-ai-pro');
    assert.equal(pro.linked, true);
    assert.equal(pro.models[0].id, 'gemini-4-neon');

    // Failed re-login keeps the existing connection intact.
    const retry = accounts.login('google-ai-pro');
    const retryEvents = [];
    for await (const ev of retry) {
        retryEvents.push(ev);
        if (ev.asks) retry.answer('bad-code');
    }
    assert.ok(retryEvents.at(-1).error);
    assert.equal((await accounts.list()).find(a => a.id === 'google-ai-pro').linked, true);

    // Ask through session.mjs without session.mjs knowing anything about agy.
    const reply = await ask({ accounts, provider: 'google-ai-pro', model: 'gemini-4-neon', level: 'low', system: 'Be brief.', prompt: 'Say hi' });
    assert.equal(reply, 'Hello from Pro');

    // Verify isolated HOME, token-storage env, and lean reader.md agent.
    const acpEnv = JSON.parse(fs.readFileSync(path.join(home, 'google-ai-pro', 'acp-env.json'), 'utf8'));
    assert.equal(acpEnv.forceFile, '1');
    assert.equal(acpEnv.hasAgent, true);

    // Tool round-trip over local HTTP MCP bridge.
    const echoTool = { name: 'echo', label: 'echo', description: 'echo', parameters: Type.Object({ word: Type.String() }), execute: async (_, { word }) => ({ content: [{ type: 'text', text: `got:${word}` }], details: {} }) };
    const toolReply = await ask({ accounts, provider: 'google-ai-pro', model: 'gemini-4-neon', level: 'low', system: 'Use tools.', prompt: 'Use tool now', tools: [echoTool] });
    assert.equal(toolReply, 'Tool said: got:selected');

    // Quota message returned as normal text becomes ModelTrouble('quota').
    await assert.rejects(
        ask({ accounts, provider: 'google-ai-pro', model: 'gemini-4-neon', level: 'low', system: 'Be brief.', prompt: 'Quota mode' }),
        err => err instanceof ModelTrouble && err.reason === 'quota'
    );

    await accounts.logout('google-ai-pro');
    assert.equal((await accounts.list()).find(a => a.id === 'google-ai-pro').linked, false);
});

test('Google AI Pro paints with its own image tool only, and only a picture of its own conversation counts', async t => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-pro-')), { command } = makeFakeAgy(t), accounts = new Accounts(home, { pro: { command, authCommand: command } });
    t.after(async () => { await accounts.close(); fs.rmSync(home, { recursive: true, force: true }); });
    const asked = { accounts, provider: 'google-ai-pro', model: 'gemini-4-neon' };
    assert.equal((await paint(asked, draw => draw('a lamp'))).toString(), 'cancelled selected');

    // The conversation stays, also when the reader signs out, and is gone on with; only when agy has lost it, it is told what was said.
    const brain = path.join(home, 'google-ai-pro', '.gemini', 'antigravity-cli', 'brain'), kept = [], conversation = { id: 'sess-1', keep: id => kept.push(id) };
    const link = async () => { const signing = accounts.login('google-ai-pro'); for await (const event of signing) if (event.asks) signing.answer('code'); };
    const history = [{ role: 'user', content: [{ type: 'text', text: 'a green one' }], timestamp: 1 }];
    const more = () => accounts.pro.paint({ conversation }, async draw => (await draw('a blue lamp', { history })).image.toString());
    await accounts.logout('google-ai-pro');
    assert.deepEqual(fs.readdirSync(path.join(brain, 'sess-1')), ['a b.png']);
    await link();
    assert.equal(await more(), 'cancelled selected');
    assert.deepEqual(kept, []);
    fs.rmSync(brain, { recursive: true });
    assert.equal(await more(), 'cancelled selected told');
    assert.deepEqual(kept, ['sess-1']);
    fs.rmSync(brain, { recursive: true });
    await assert.rejects(paint(asked, async draw => { await draw('a lamp'); await draw('a lamp again'); }), ModelTrouble, 'the picture of before is not a new one');
    await assert.rejects(paint(asked, draw => draw('elsewhere')), error => error instanceof ModelTrouble);
});
