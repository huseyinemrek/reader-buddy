// The reader's own accounts with the companies whose models answer. Pi signs in to them and keeps their keys, in a file
// that no model can read (the box of sandbox.mjs does not hold it).
import fs from 'node:fs';
import path from 'node:path';
import { pi } from './pi.mjs';
import { Telling } from './telling.mjs';
import { createGeminiPro, PROVIDER_ID as GEMINI_PRO_ID, PROVIDER_NAME as GEMINI_PRO_NAME } from './gemini-pro.mjs';

const { getSupportedThinkingLevels } = await import('@earendil-works/pi-ai');

export const PROVIDERS = {
    'google-ai-pro': { name: GEMINI_PRO_NAME, paints: true }, 'google-ai-ultra': { name: 'Google AI Ultra' }, 'openai-codex': { name: 'ChatGPT', way: 'device_code', paints: true }, anthropic: { name: 'Claude', way: 'copy_code' }, xai: { name: 'Grok' }
};

const MOST = 4;   // accounts of one company
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };

/**
 * Up to four accounts of each company, of which one is in use. The first ones live in `folder`, the others in accounts/<number>/
 * below it, each with a file of keys of its own; accounts.json says which one is in use.
 */
export class Accounts {
    logins = new Map(); runtimes = new Map();
    constructor(folder, { pro } = {}) {
        this.pro = createGeminiPro({ folder: path.join(folder, GEMINI_PRO_ID), ...pro });   // agy signs in to this one itself: one account
        this.folder = folder; this.chosen = path.join(folder, 'accounts.json'); this.providers = PROVIDERS;
        fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
        this.runtime = this.runtimeOf(1);
    }
    folderOf(number) { return number === 1 ? this.folder : path.join(this.folder, 'accounts', String(number)); }
    runtimeOf(number) {
        if (!this.runtimes.has(number)) {
            const folder = this.folderOf(number), file = name => path.join(folder, name);
            fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
            this.runtimes.set(number, pi.ModelRuntime.create({ authPath: file('auth.json'), modelsPath: file('models.json'), modelsStorePath: file('models-store.json'), refreshOnCreate: false, allowModelNetwork: false }).then(runtime => {
                runtime.registerNativeProvider(this.pro.provider);
                return runtime;
            }));
        }
        return this.runtimes.get(number);
    }
    async refreshPro() {
        const provider = this.pro.provider;
        await Promise.all([...this.runtimes.values()].map(async pending => {
            const runtime = await pending;
            runtime.registerNativeProvider(provider);
            await runtime.refresh({ allowNetwork: false, providers: [GEMINI_PRO_ID] }).catch(() => {});
        }));
    }
    /** The number of the account in use. */
    numberOf(id) { return readJson(this.chosen)[id] || 1; }
    /** Pi with the account in use: who asks a model asks it here. */
    of(id) { return this.runtimeOf(this.numberOf(id)); }
    use(id, number) { fs.writeFileSync(this.chosen, JSON.stringify({ ...readJson(this.chosen), [id]: number })); }
    /** Whose account it is, as far as the keys tell. */
    ownerOf(id, number) { const key = readJson(path.join(this.folderOf(number), 'auth.json'))[id]; return key?.email || key?.accountId || null; }
    async linked(id) {
        if (id === GEMINI_PRO_ID) return await this.pro.isLinked().catch(() => false) ? [1] : [];
        const numbers = Array.from({ length: MOST }, (_, i) => i + 1).filter(number => number === 1 || fs.existsSync(this.folderOf(number)));
        const there = await Promise.all(numbers.map(async number => await (await this.runtimeOf(number)).checkAuth(id).catch(() => null) && number));
        return there.filter(Boolean);
    }
    async list() {
        return Promise.all(Object.entries(this.providers).map(async ([id, { name, paints }]) => {
            const numbers = await this.linked(id), used = this.numberOf(id), runtime = await this.of(id);
            if (id === GEMINI_PRO_ID && numbers.length) { await this.pro.discoverModels().catch(() => null); await this.refreshPro(); }
            return {
                id, name, canImage: Boolean(paints), linked: numbers.includes(used), full: numbers.length === (id === GEMINI_PRO_ID ? 1 : MOST),
                accounts: numbers.map(number => { const owner = this.ownerOf(id, number); return { number, used: number === used, name: owner?.includes('@') ? owner : null }; }),
                models: runtime.getModels(id).map(model => ({ id: model.id, name: model.name || model.id, levels: getSupportedThinkingLevels(model) }))
            };
        }));
    }
    /**
     * Starts signing in; what the reader must do is told: { url, code, says } and { asks }, which `answer` answers. A new try ends the
     * one before. The account gets a number that is free and is in use from then on; the ones that were there stay.
     */
    login(id) {
        this.logins.get(id)?.stop();
        const telling = new Telling(), { signal } = telling;
        this.logins.set(id, telling);
        const prompt = question => question.type === 'select' ? Promise.resolve((question.options.find(option => option.id === this.providers[id].way) || question.options[0]).id) : new Promise((resolve, reject) => {
            telling.answer = resolve;
            AbortSignal.any([signal, question.signal].filter(Boolean)).addEventListener('abort', () => reject(new Error('Stopped.')), { once: true });
            telling.tell({ asks: question.message || { key: 'server.model.pasteCode' } });
        });
        const notify = event => telling.tell({ auth_url: { url: event.url, says: event.instructions }, device_code: { url: event.verificationUri, code: event.userCode } }[event.type] || { says: event.message });
        const signIn = async () => {
            if (id === GEMINI_PRO_ID) {
                await this.pro.login({ signal: AbortSignal.any([signal, AbortSignal.timeout(15 * 60000)]), prompt, notify });
                await this.pro.discoverModels().catch(() => null);
                await this.refreshPro();
                return;
            }
            const there = await this.linked(id), number = [1, 2, 3, 4].find(one => !there.includes(one));
            if (!number) throw new Error('full');
            const runtime = await this.runtimeOf(number);
            await runtime.login(id, 'oauth', { signal: AbortSignal.any([signal, AbortSignal.timeout(15 * 60000)]), prompt, notify });
            await runtime.settleCredentialWrites();
            const owner = this.ownerOf(id, number), same = owner && there.find(other => this.ownerOf(id, other) === owner);
            // The same account once more: its newer keys take the place of the old ones.
            if (same) await this.logout(id, same);
            this.use(id, number);
        };
        signIn().then(() => telling.tell({ linked: true }), error => telling.tell({ error: signal.aborted ? { key: 'server.model.loginStopped' } : error.message === 'full' ? { key: 'server.model.accountsFull', params: { count: MOST } } : error.message }))
            .finally(() => { telling.end(); if (this.logins.get(id) === telling) this.logins.delete(id); });
        return telling;
    }
    /** Takes an account away; when it was the one in use, another takes its place. */
    async logout(id, number = this.numberOf(id)) {
        if (id === GEMINI_PRO_ID) { await this.pro.logout(); await this.refreshPro(); return; }
        const runtime = await this.runtimeOf(number);
        await runtime.logout(id); await runtime.settleCredentialWrites();
        if (number === this.numberOf(id)) this.use(id, (await this.linked(id))[0] || 1);
    }
    async close() { await this.pro.shutdown(); }
}
