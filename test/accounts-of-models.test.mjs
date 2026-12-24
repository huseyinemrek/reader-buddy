// Several accounts of one company: a new one is put beside the old ones, one is in use, and none is lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Accounts } from '../ai/accounts.mjs';

test('accounts stand side by side, change places, and the same one is not kept twice', async t => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-accounts-')), accounts = new Accounts(home), id = 'openai-codex';
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    let owner = 'a';
    const runtimeOf = accounts.runtimeOf.bind(accounts);
    // Pi without a company: signing in writes a key, as Pi does.
    accounts.runtimeOf = number => {
        const file = path.join(accounts.folderOf(number), 'auth.json'), keys = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : {};
        return runtimeOf(number).then(runtime => ({ getModels: () => runtime.getModels(id), settleCredentialWrites: async () => {}, checkAuth: async () => keys()[id], logout: async () => fs.writeFileSync(file, '{}'), login: async () => { if (!owner) throw new Error('refused'); fs.writeFileSync(file, JSON.stringify({ [id]: { accountId: owner } })); } }));
    };
    const signIn = async who => { owner = who; const told = []; for await (const event of accounts.login(id)) told.push(event); return told.at(-1); }, state = async () => { const { linked, accounts: own } = (await accounts.list()).find(entry => entry.id === id); return [linked, own.map(({ number, used }) => `${number}${used ? '*' : ''}`).join(' ')]; };
    assert.deepEqual(await signIn('a'), { linked: true }); await signIn('b');
    assert.deepEqual(await state(), [true, '1 2*']);
    assert.ok((await signIn(null)).error);
    assert.deepEqual(await state(), [true, '1 2*'], 'a sign-in that fails takes nothing away');
    await signIn('a');
    assert.deepEqual(await state(), [true, '2 3*'], 'the same account is not there twice');
    accounts.use(id, 2); await accounts.logout(id);
    assert.deepEqual(await state(), [true, '3*']);
    await signIn('c'); await signIn('d'); await signIn('e');
    assert.equal((await signIn('f')).error.key, 'server.model.accountsFull');
});
