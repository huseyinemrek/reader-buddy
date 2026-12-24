// Google AI Pro (`agy`) identity, isolated environment, model metadata, and OAuth CLI login/status helpers.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { say } from '../../server/http.mjs';

export const PROVIDER_ID = 'google-ai-pro';
export const PROVIDER_NAME = 'Google AI Pro';
export const ACP_API = 'antigravity-acp';
export const MAX_TURN_BYTES = 150 * 1024;
export const CONTROL_TIMEOUT_MS = 20_000;
export const TOOL_TIMEOUT_MS = 600_000;
export const STOP_GRACE_MS = 1500;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

const LOGIN_TIMEOUT_MS = 600_000;
const STATUS_TIMEOUT_MS = 12_000;
const WINDOWS = process.platform === 'win32';
const TOOLS_DIR = path.resolve(import.meta.dirname, '..', '..', '.tools');

export const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const cleanText = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/gu, '');
export const redact = text => String(text || '').replace(/Bearer\s+[A-Za-z0-9._-]+/giu, 'Bearer [REDACTED]').replace(/AIza[0-9A-Za-z_-]{20,}/gu, '[REDACTED]');
const sha256 = value => createHash('sha256').update(String(value || '')).digest('hex');

export function makeModel(entry) {
    const id = typeof entry === 'string' ? entry : entry.id, name = entry?.name || id;
    return {
        id, name, api: ACP_API, provider: PROVIDER_ID, baseUrl: 'acp://agy',
        reasoning: typeof entry?.reasoning === 'boolean' ? entry.reasoning : true, input: ['text'],
        contextWindow: Number.isFinite(entry?.contextWindow) && entry.contextWindow > 0 ? entry.contextWindow : 1_000_000,
        maxTokens: Number.isFinite(entry?.maxTokens) && entry.maxTokens > 0 ? entry.maxTokens : 65_536,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    };
}

export const FALLBACK_MODELS = [
    makeModel({ id: 'gemini-4-neon', name: 'Gemini 4 Neon' }),
    makeModel({ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }),
    makeModel({ id: 'gemini-4-carbon', name: 'Gemini 4 Carbon' })
];

export function findAgy(explicit) {
    if (explicit) return Array.isArray(explicit) ? explicit : [explicit];
    const file = WINDOWS ? 'agy.exe' : 'agy';
    const dirs = [TOOLS_DIR, ...String(process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute)];
    for (const dir of dirs) {
        const candidate = path.join(dir, file);
        if (fs.existsSync(candidate)) return [candidate];
    }
    return null;
}

export function isolatedEnv(home) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|PROGRAMFILES.*|SYSTEMDRIVE|ProgramData|OS|PROCESSOR_ARCHITECTURE|LANG|LC_ALL)$/iu.test(key)));
    const dirs = { APPDATA: 'Roaming', LOCALAPPDATA: 'Local', XDG_CONFIG_HOME: '.config', XDG_DATA_HOME: '.local', XDG_CACHE_HOME: '.cache', TEMP: 'tmp' };
    for (const [key, sub] of Object.entries(dirs)) {
        env[key] = path.join(home, sub);
        fs.mkdirSync(env[key], { recursive: true, mode: 0o700 });
    }
    return {
        ...env, TMP: env.TEMP, TMPDIR: env.TEMP, HOME: home, USERPROFILE: home, GEMINI_CLI_HOME: home,
        AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', AGY_CLI_DISABLE_AUTO_UPDATE: '1', DISABLE_AUTOUPDATER: '1', NO_COLOR: '1', BROWSER: 'none'
    };
}

export function extractLoginUrl(line) {
    const raw = String(line || '').match(/https:\/\/[^\s<>"'\x1b]+/u)?.[0];
    if (!raw || !URL.canParse(raw)) return null;
    const url = new URL(raw);
    if (url.username || url.password || url.host !== 'accounts.google.com' || !/auth|login|signin/iu.test(url.pathname)) return null;
    return url.searchParams.get('redirect_uri') === 'https://antigravity.google/oauth-callback' ? url.href : null;
}

export function parseIdentity(stdout, stderr, code) {
    if (code !== 0) return null;
    const email = `${stdout || ''}${stderr || ''}`.match(/Signed in as\s+([^\s]+@[^\s]+)\s+\(Google OAuth\)/iu)?.[1];
    return email ? sha256(email.toLowerCase()) : null;
}

export async function runAgyAuth(action, home, { binary, signal, notify, prompt } = {}) {
    const command = findAgy(binary);
    if (!command) throw new Error(say('en', action === 'login' ? 'server.noAgyHere' : 'server.noAgy'));
    const [bin, ...prefix] = command;
    const args = action === 'login' ? [...prefix, 'login', '--no-browser'] : [...prefix, 'login', '--status'];
    const cwd = await fsp.mkdtemp(path.join(os.tmpdir(), 'ink-agy-auth-'));
    try {
        signal?.throwIfAborted();
        const child = spawn(bin, args, { cwd, env: isolatedEnv(home), windowsHide: true, shell: false, detached: !WINDOWS });
        let out = '', err = '', urlSent = false, timedOut = false;
        const kill = () => {
            if (child.exitCode !== null || child.signalCode || !child.pid) return;
            if (!WINDOWS) { try { process.kill(-child.pid, 'SIGKILL'); return; } catch {} }
            try { child.kill('SIGKILL'); } catch {}
        };
        const timer = setTimeout(() => { timedOut = true; kill(); }, action === 'login' ? LOGIN_TIMEOUT_MS : STATUS_TIMEOUT_MS);
        signal?.addEventListener('abort', kill, { once: true });
        child.stdin.on('error', () => {});
        for (const [streamName, stream] of [['out', child.stdout], ['err', child.stderr]]) {
            createInterface({ input: stream }).on('line', line => {
                if (signal?.aborted) return;
                const clean = line.replace(/\x1b\[[\d;?]*[a-zA-Z]/gu, '');
                if (action === 'login') {
                    const url = !urlSent && extractLoginUrl(clean);
                    if (url) {
                        urlSent = true;
                        notify?.({ type: 'auth_url', url });
                        Promise.resolve(prompt?.({ type: 'text', message: { key: 'server.pasteCallback' }, signal }))
                            .then(code => child.stdin.end(`${String(code || '').trim()}\n`), () => kill());
                    }
                    return;
                }
                if (streamName === 'out') out = `${out}${clean}\n`.slice(-16_000); else err = `${err}${clean}\n`.slice(-16_000);
            });
        }
        const closed = new Promise((resolve, reject) => {
            child.once('error', () => reject(new Error(say('en', 'server.agyNotStarted'))));
            child.once('close', resolve);
        });
        if (action !== 'login') child.stdin.end('');
        let code;
        try { code = await closed; } finally { clearTimeout(timer); signal?.removeEventListener('abort', kill); }
        signal?.throwIfAborted();
        if (timedOut) throw new Error(say('en', 'server.timeout'));
        if (action === 'login' && !urlSent) throw new Error(say('en', 'server.noLoginLink'));
        if (action === 'status') return parseIdentity(out, err, code);
        if (code !== 0) throw new Error(say('en', 'server.googleNotFinished'));
        return true;
    } finally {
        await fsp.rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
}
