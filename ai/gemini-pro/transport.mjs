// ACP stdio JSON-RPC client, local loopback MCP tool bridge, permission gate, and 150 KB prompt splitting.
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { say } from '../../server/http.mjs';
import { CONTROL_TIMEOUT_MS, MAX_BODY_BYTES, STOP_GRACE_MS, TOOL_TIMEOUT_MS, findAgy, isolatedEnv, isRecord } from './auth.mjs';

export const BRIDGE_NAME = 'pi';
const READER_AGENT = `---
name: reader
description: Answers the requests of the reading app with nothing but what the request brings along.
mainAgent: true
excludeDefaultComponents: true
tools: []
---
Follow the task and its requested output language and format.
`;

function isInternalTool(toolCall, bridgeName, agyHome) {
    if (!isRecord(toolCall)) return false;
    const name = String(toolCall.name || toolCall.title || '').toLowerCase();
    const input = isRecord(toolCall.args) ? toolCall.args : isRecord(toolCall.rawInput) ? toolCall.rawInput : null;
    if (new RegExp(`^mcp_{1,2}${bridgeName}_{1,2}\\w`, 'iu').test(name)) return true;
    if (name === 'call_mcp_tool' && (input?.ServerName || input?.serverName) === bridgeName) return true;
    if (name === 'read_file' && agyHome) {
        const filePath = input?.Path || input?.path || toolCall.locations?.[0]?.path;
        if (typeof filePath === 'string' && filePath.trim()) {
            const root = path.resolve(agyHome), target = path.resolve(root, filePath), rel = path.relative(root, target);
            return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel)) && new RegExp(`[/\\\\]mcp[/\\\\]${bridgeName}[/\\\\]`, 'iu').test(target);
        }
    }
    return false;
}

export function decidePermission(params, { bridgeName, agyHome, allowTools }) {
    if (allowTools && isInternalTool(params?.toolCall, bridgeName, agyHome)) {
        const options = Array.isArray(params?.options) ? params.options : [];
        const pick = options.find(o => o.kind === 'allow_once') || options.find(o => o.kind === 'allow_always') || options.find(o => /\ballow\b|\bapprove\b|\byes\b/iu.test(String(o.name || '')));
        if (pick?.optionId) return { outcome: { outcome: 'selected', optionId: pick.optionId } };
    }
    return { outcome: { outcome: 'cancelled' } };
}

class RpcConnection {
    pending = new Map(); notifications = new Map(); requests = new Map(); nextId = 1; buffer = ''; closed = false;
    constructor(input, output) {
        this.input = input; this.output = output;
        this.onData = chunk => {
            this.buffer += chunk.toString('utf8');
            for (let nl = this.buffer.indexOf('\n'); nl !== -1; nl = this.buffer.indexOf('\n')) {
                const line = this.buffer.slice(0, nl).replace(/\r$/u, '');
                this.buffer = this.buffer.slice(nl + 1);
                if (line.trim()) this.process(line);
            }
        };
        input.on('data', this.onData);
        input.once('end', () => this.close(new Error('ACP stream ended')));
        input.once('error', error => this.close(error));
    }
    onNotification(method, fn) {
        const set = this.notifications.get(method) || new Set();
        set.add(fn); this.notifications.set(method, set);
        return () => set.delete(fn);
    }
    onRequest(method, fn) { this.requests.set(method, fn); }
    request(method, params, { signal, timeoutMs } = {}) {
        if (this.closed) return Promise.reject(this.closeError || new Error('ACP connection closed'));
        if (signal?.aborted) return Promise.reject(new Error('Antigravity ACP request aborted'));
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            let timer;
            const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
            const onAbort = () => { if (this.pending.delete(id)) { cleanup(); reject(new Error('Antigravity ACP request aborted')); } };
            if (timeoutMs > 0) timer = setTimeout(() => { if (this.pending.delete(id)) { cleanup(); reject(new Error(`ACP timeout: ${method}`)); } }, timeoutMs);
            signal?.addEventListener('abort', onAbort, { once: true });
            this.pending.set(id, { resolve: v => { cleanup(); resolve(v); }, reject: e => { cleanup(); reject(e); } });
            try { this.write({ jsonrpc: '2.0', id, method, params }); } catch (error) { if (this.pending.delete(id)) cleanup(); reject(error); }
        });
    }
    notify(method, params) { if (!this.closed) { try { this.write({ jsonrpc: '2.0', method, params }); } catch {} } }
    write(msg) { if (this.closed || !this.output.writable) throw new Error('ACP stream not writable'); this.output.write(`${JSON.stringify(msg)}\n`); }
    close(error) {
        if (this.closed) return;
        this.closed = true; this.closeError = error || new Error('ACP closed'); this.input.off('data', this.onData);
        for (const [id, entry] of this.pending) { this.pending.delete(id); entry.reject(this.closeError); }
    }
    process(line) {
        let msg; try { msg = JSON.parse(line); } catch { return; }
        if (!isRecord(msg)) return;
        if ('id' in msg && msg.id != null && !('method' in msg)) {
            const entry = this.pending.get(msg.id);
            if (!entry) return;
            this.pending.delete(msg.id);
            if (isRecord(msg.error)) entry.reject(new Error(msg.error.message || 'ACP error'));
            else entry.resolve(msg.result);
            return;
        }
        if (typeof msg.method !== 'string') return;
        if ('id' in msg && msg.id != null) {
            const handler = this.requests.get(msg.method);
            if (!handler) { try { this.write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Unsupported: ${msg.method}` } }); } catch {} return; }
            Promise.resolve(handler(msg.params)).then(result => { if (!this.closed) this.write({ jsonrpc: '2.0', id: msg.id, result }); },
                error => { if (!this.closed) this.write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: error?.message || String(error) } }); });
            return;
        }
        for (const fn of this.notifications.get(msg.method) || []) { try { fn(msg.params); } catch {} }
    }
}

export class McpBridge {
    token = randomBytes(24).toString('hex'); server = null; port = null; tools = []; onCall = null; seq = 1; pending = new Map();
    get config() { return this.port ? { type: 'http', name: BRIDGE_NAME, url: `http://127.0.0.1:${this.port}/mcp`, headers: [{ name: 'Authorization', value: `Bearer ${this.token}` }] } : null; }
    async start() {
        if (this.server && this.port) return;
        const srv = http.createServer((req, res) => void this.handle(req, res));
        await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(0, '127.0.0.1', () => { srv.off('error', reject); resolve(); }); });
        this.server = srv; this.port = srv.address().port;
    }
    rejectAll(error) { for (const [id, entry] of this.pending) { this.pending.delete(id); entry.reject(error); } }
    async stop() {
        this.rejectAll(new Error('Bridge stopped'));
        const srv = this.server; this.server = null; this.port = null;
        if (srv) await new Promise(resolve => { const t = setTimeout(resolve, 1000); srv.close(() => { clearTimeout(t); resolve(); }); });
    }
    async handle(req, res) {
        if (String(req.url || '/').split('?')[0] !== '/mcp') return res.writeHead(404).end();
        const raw = String(req.headers.authorization || ''), token = raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
        const a = Buffer.from(this.token), b = Buffer.from(token);
        if (a.length !== b.length || !timingSafeEqual(a, b)) return res.writeHead(401).end();
        if (req.method === 'DELETE') return res.writeHead(200).end();
        if (req.method !== 'POST') return res.writeHead(405).end();
        const chunks = []; let total = 0;
        try {
            for await (const c of req) { total += c.length; if (total > MAX_BODY_BYTES) throw new Error('Body too large'); chunks.push(c); }
        } catch { return res.writeHead(400).end(); }
        let msg; try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return res.writeHead(400).end(); }
        if (!isRecord(msg) || (msg.id === undefined && !res.writableEnded)) return res.writeHead(202).end();
        const ok = result => !res.writableEnded && res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
        const fail = (code, message) => !res.writableEnded && res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code, message } }));
        if (msg.method === 'initialize') return ok({ protocolVersion: msg.params?.protocolVersion || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'reader-pi-tools', version: '1.0.0' } });
        if (msg.method === 'ping' || msg.method === 'server/discover') return ok({});
        if (msg.method === 'tools/list') return ok({ tools: this.tools.map(t => ({ name: t.name, description: t.description || t.name, inputSchema: isRecord(t.parameters) ? { type: 'object', properties: {}, ...t.parameters } : { type: 'object', properties: {} } })) });
        if (msg.method !== 'tools/call') return fail(-32601, `Unsupported: ${msg.method}`);
        const name = String(msg.params?.name || ''), args = isRecord(msg.params?.arguments) ? msg.params.arguments : {};
        if (!name || !this.onCall) return ok({ content: [{ type: 'text', text: `Tool bridge inactive for ${name}` }], isError: true });
        const id = `pi_acp_${this.seq++}`;
        try {
            const result = await new Promise((resolve, reject) => {
                const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Tool ${name} timed out`)); }, TOOL_TIMEOUT_MS);
                const entry = { id, name, arguments: args, resolve: v => { clearTimeout(timer); this.pending.delete(id); resolve(v); }, reject: e => { clearTimeout(timer); this.pending.delete(id); reject(e); } };
                req.once('close', () => { if (!res.writableEnded && this.pending.has(id)) entry.reject(new Error('Disconnected')); });
                this.pending.set(id, entry);
                this.onCall(entry);
            });
            ok(result);
        } catch (error) { ok({ content: [{ type: 'text', text: error?.message || String(error) }], isError: true }); }
    }
}

async function ensureAgentDir(home) {
    const dir = path.join(home, 'agent'), target = path.join(dir, '.agents', 'agents', 'reader.md');
    if (!fs.existsSync(target)) {
        await fsp.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
        await fsp.writeFile(target, READER_AGENT, { mode: 0o600 });
    }
    return dir;
}

export class AcpClient {
    child = null; rpc = null; initResult = null; listeners = new Set(); onPermission = null; starting = null;
    constructor(options = {}) { this.options = options; }
    get alive() { return Boolean(this.child && this.child.exitCode === null && this.child.signalCode === null && this.rpc && !this.rpc.closed); }
    async start(signal) {
        if (this.alive && this.initResult) return this.initResult;
        return this.starting ||= this.spawnAndInit(signal).finally(() => { this.starting = null; });
    }
    async spawnAndInit(signal) {
        const cmd = findAgy(this.options.command);
        if (!cmd) throw new Error(say('en', 'server.noAgy'));
        const [bin, ...prefix] = cmd, home = this.options.home, agentDir = home && !this.options.ownTools && await ensureAgentDir(home);   // (our agent has no tools; agy's own has the one that paints)
        const args = this.options.args || [...prefix, 'acp', '--stdio', '--sandbox', '--disable-telemetry', ...(home ? ['--gemini-dir', path.join(home, '.gemini')] : []), '--app-data-dir', 'antigravity-cli', ...(agentDir ? ['--add-dir', agentDir, '--agent', 'reader'] : [])];
        const child = spawn(bin, args, { cwd: this.options.cwd || process.cwd(), env: this.options.env || (home ? isolatedEnv(home) : process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
        this.child = child;
        const rpc = new RpcConnection(child.stdout, child.stdin);
        this.rpc = rpc;
        rpc.onNotification('session/update', p => { if (isRecord(p) && typeof p.sessionId === 'string' && isRecord(p.update)) for (const fn of this.listeners) fn(p); });
        rpc.onRequest('session/request_permission', p => (isRecord(p) && this.onPermission ? this.onPermission(p) : { outcome: { outcome: 'cancelled' } }));
        const spawnErr = new Promise((_, reject) => child.once('error', err => { rpc.close(err); reject(new Error(say('en', 'server.acpNotStarted', { error: err.message }))); }));
        child.once('exit', (code, sig) => {
            if (this.child === child) { this.child = null; this.initResult = null; }
            rpc.close(new Error(say('en', 'server.acpEnded', { code: code ?? 'null', signal: sig ?? 'null' })));
            this.options.onExit?.();
        });
        try {
            return this.initResult = await Promise.race([rpc.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'reader-pi-acp', version: '1.0.0' } }, { signal, timeoutMs: CONTROL_TIMEOUT_MS }), spawnErr]);
        } catch (error) { await this.stop(); throw error; }
    }
    newSession(params, signal) { return this.rpc.request('session/new', params, { signal, timeoutMs: CONTROL_TIMEOUT_MS }); }
    loadSession(params, signal) { return this.rpc.request('session/load', params, { signal, timeoutMs: CONTROL_TIMEOUT_MS }); }
    setConfigOption(sessionId, configId, value, signal) { return this.rpc.request('session/set_config_option', { sessionId, configId, value }, { signal, timeoutMs: CONTROL_TIMEOUT_MS }); }
    setModel(sessionId, modelId, signal) { return this.rpc.request('session/set_model', { sessionId, modelId }, { signal, timeoutMs: CONTROL_TIMEOUT_MS }); }
    prompt(params, signal) { return this.rpc.request('session/prompt', params, { signal }); }
    cancel(sessionId) { this.rpc?.notify('session/cancel', { sessionId }); }
    async closeSession(sessionId) { if (this.rpc && !this.rpc.closed) await this.rpc.request('session/close', { sessionId }, { timeoutMs: 2500 }).catch(() => {}); }
    async stop() {
        const child = this.child, rpc = this.rpc; this.child = null; this.rpc = null; this.initResult = null;
        rpc?.close(new Error('Stopped'));
        if (!child || child.exitCode !== null || child.signalCode !== null) return;
        await new Promise(resolve => {
            let done = false;
            const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(); } };
            child.once('exit', finish); child.once('close', finish);
            try { child.stdin?.end(); child.kill('SIGTERM'); } catch { return finish(); }
            const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(); }, STOP_GRACE_MS);
        });
    }
}
