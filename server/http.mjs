// What every address of the server needs: refusing in the reader's language, reading what was sent, and sending answers.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import tr from '../frontend/src/i18n/words/tr.js';
import en from '../frontend/src/i18n/words/en.js';

const gzip = promisify(zlib.gzip);
const WORDS = { tr, en };
const lookup = (words, key) => {
    const found = key.split('.').reduce((part, name) => part?.[name], words);
    return typeof found === 'string' ? found : undefined;
};

export const TYPES = {
    html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
    css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', svg: 'image/svg+xml', png: 'image/png',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', epub: 'application/epub+zip', pdf: 'application/pdf'
};
export const typeOf = name => TYPES[path.extname(name).slice(1).toLowerCase()] || 'application/octet-stream';

export function languageOf(request) {
    const raw = String(request?.headers?.['x-language'] || request?.headers?.['x-reader-language'] || '').trim().toLowerCase().slice(0, 2);
    return WORDS[raw] ? raw : 'tr';
}

/** Renders a dictionary key in the reader's language; nested { key, params } values are translated too. */
export function say(language, key, params = {}) {
    const words = WORDS[language] || tr;
    const text = (params.count === 1 ? lookup(words, `${key}One`) : undefined) ?? lookup(words, key) ?? lookup(tr, key) ?? key;
    return text.replace(/\{(\w+)\}/gu, (whole, name) => {
        const value = params[name];
        if (value === undefined) return whole;
        return value && typeof value === 'object' && value.key ? say(language, value.key, value.params) : String(value);
    });
}

/** An answer that says no in the reader's language. Everything else thrown is a server fault. */
export class Refusal extends Error {
    constructor(status, key, params = {}, extra = {}) {
        super(say('tr', key, params));
        this.status = status;
        this.key = key;
        this.params = params;
        if (extra.code) this.code = extra.code;
        if (extra.retryAfter !== undefined) this.retryAfter = extra.retryAfter;
        if (extra.details) this.details = extra.details;
    }
    tell(language) { return say(language, this.key, this.params); }
}

/** The parts of what is sent, without cutting the line when reading stops early: a refusal must still reach the sender. */
export const partsOf = request => request.iterator({ destroyOnReturn: false });

export async function bytesOf(request, most, key = 'server.requestTooBig', params = {}) {
    const parts = []; let size = 0;
    for await (const part of partsOf(request)) {
        size += part.length;
        if (size > most) throw new Refusal(413, key, params);
        parts.push(part);
    }
    return Buffer.concat(parts);
}

export async function body(request) {
    const bytes = await bytesOf(request, 1e6, 'server.requestTooBig');
    try { return JSON.parse(bytes.toString() || '{}'); }
    catch { throw new Refusal(400, 'server.badJson'); }
}

/** A text somebody has typed, without outer whitespace; refused when longer than `most`. */
export function written(value, most, fieldKey) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text.length > most) throw new Refusal(400, 'server.textTooLong', { field: { key: fieldKey }, max: most });
    return text;
}

/** What is told of work that goes on names its wording by { key, params }; each listener reads it in their own language. */
export const told = (event, language) => Object.fromEntries(Object.entries(event).map(([name, value]) => [name, value?.key ? say(language, value.key, value.params) : value]));

/** Sends a controller answer descriptor: { status, json, telling, file, bytes, type, keep, immutable, revalidate, download, noStore, cookie, headers }. */
export async function send(request, response, { status = 200, json, telling, file, bytes, type, keep, immutable, revalidate, download, noStore, cookie, headers: extra } = {}, policy) {
    const language = languageOf(request);
    const cache = noStore ? 'private, no-store' : immutable ? 'public, max-age=31536000, immutable' : keep ? 'private, max-age=604800' : 'no-cache';
    const headers = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': cache, ...extra };
    if (policy && !headers['Content-Security-Policy']) headers['Content-Security-Policy'] = policy;
    if (cookie) headers['Set-Cookie'] = cookie;
    if (download) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(download.replace(/[/\\]/gu, ' ')).replace(/['()*]/gu, c => `%${c.charCodeAt(0).toString(16)}`)}`;
    if (telling) {   // one line of JSON for each thing that happens
        response.writeHead(status, { ...headers, 'Content-Type': 'application/x-ndjson; charset=utf-8' }).flushHeaders();
        for await (const event of telling) {
            if (response.destroyed) return;
            response.write(`${JSON.stringify(told(event, language))}\n`);
        }
        response.end();
        return;
    }
    if (file) {
        const facts = await fs.promises.stat(file).catch(() => null);
        if (!facts?.isFile()) throw new Refusal(404, 'server.noFile');
        headers.ETag = `"${facts.mtimeMs.toString(36)}-${facts.size.toString(36)}"`;
        if (request.headers['if-none-match'] === headers.ETag) { response.writeHead(304, headers).end(); return; }
        bytes = await fs.promises.readFile(file);
        type = typeOf(file);
    } else if (json !== undefined) {
        bytes = Buffer.from(JSON.stringify(json));
        type = TYPES.json;
        if (revalidate) {
            headers.ETag = `"${crypto.createHash('sha1').update(bytes).digest('base64url')}"`;
            if (request.headers['if-none-match'] === headers.ETag) { response.writeHead(304, headers).end(); return; }
        }
    }
    if (bytes.length > 1400 && /text|json|javascript|svg/u.test(type) && /\bgzip\b/u.test(request.headers['accept-encoding'] || '')) {
        bytes = await gzip(bytes, { level: 5 });
        headers['Content-Encoding'] = 'gzip';
        headers.Vary = headers.Vary ? `${headers.Vary}, Accept-Encoding` : 'Accept-Encoding';
    }
    response.writeHead(status, { ...headers, 'Content-Type': type, 'Content-Length': bytes.length }).end(request.method === 'HEAD' ? undefined : bytes);
}

/** Wraps an Express 4 async controller that returns a response descriptor for `send`. */
export const handle = (run, policy) => (req, res, next) => {
    Promise.resolve()
        .then(() => run(req, res))
        .then(result => (result !== undefined && !res.headersSent ? send(req, res, result, policy || req.appPolicy) : undefined))
        .catch(next);
};
