// Disk usage measurement and per-account storage quotas.
import fs from 'node:fs';
import path from 'node:path';
import { Refusal } from '../http.mjs';

const GIB = 1024 ** 3;
const DEFAULT_MAX_ACCOUNT_GB = 20;

export function envNumber(env, name, fallback, min = 0) {
    const raw = env[name];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    return Number.isFinite(value) && value >= min ? value : fallback;
}

export async function pathBytes(target) {
    let stats;
    try { stats = await fs.promises.lstat(target); }
    catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
    if (stats.isFile()) return stats.size;
    if (!stats.isDirectory()) return 0;
    let total = 0;
    for (const name of await fs.promises.readdir(target)) total += await pathBytes(path.join(target, name));
    return total;
}

export async function bookUsage(folder, book) {
    const readDir = path.join(folder, 'read');
    let readEntries = [];
    try { readEntries = (await fs.promises.readdir(readDir)).filter(name => name.startsWith(`${book.id}-`)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const [bookFile, textFile, cover, ...caches] = await Promise.all([
        book.file ? pathBytes(path.join(folder, 'books', book.file)) : 0,
        book.text_file ? pathBytes(path.join(folder, 'books', book.text_file)) : 0,
        book.cover && book.cover !== '-' ? pathBytes(path.join(folder, 'covers', book.cover)) : 0,
        ...readEntries.map(name => pathBytes(path.join(readDir, name)))
    ]);
    const file = bookFile + textFile;
    const cache = caches.reduce((sum, size) => sum + size, 0);
    return { file, cover, cache, total: file + cover + cache };
}

/** Measures only this reader's library data (never accounts/ or accounts.db when local uses the root folder). */
export async function accountBytes(folder) {
    let entries;
    try { entries = await fs.promises.readdir(folder); }
    catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
    const own = entries.filter(name => ['books', 'covers', 'read'].includes(name) || name.startsWith('texts-') || name.startsWith('ink.db'));
    const sizes = await Promise.all(own.map(name => pathBytes(path.join(folder, name))));
    return sizes.reduce((sum, size) => sum + size, 0);
}

function formatLimit(bytes) {
    if (bytes >= GIB) {
        const gb = bytes / GIB;
        return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
    }
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${bytes} B`;
}

export function createQuota({ maxBytes, env = process.env } = {}) {
    const limit = maxBytes !== undefined ? maxBytes : Math.round(envNumber(env, 'MAX_ACCOUNT_GB', DEFAULT_MAX_ACCOUNT_GB, 0) * GIB);
    const label = formatLimit(limit);
    const inFlight = new Map();

    async function check(folder, incoming = 0) {
        if (limit <= 0) return;
        const used = await accountBytes(folder) + (inFlight.get(folder) || 0);
        if (used + incoming > limit) throw new Refusal(413, 'server.accountFull', { size: label });
    }

    async function begin(folder) {
        if (limit <= 0) return { add() {}, finish() {} };
        const base = await accountBytes(folder);
        let added = 0, closed = false;
        const refuseIfFull = () => {
            if (base + (inFlight.get(folder) || 0) > limit) throw new Refusal(413, 'server.accountFull', { size: label });
        };
        refuseIfFull();
        return {
            add(delta) {
                added += delta;
                inFlight.set(folder, (inFlight.get(folder) || 0) + delta);
                refuseIfFull();
            },
            finish() {
                if (closed) return;
                closed = true;
                const left = (inFlight.get(folder) || 0) - added;
                if (left > 0) inFlight.set(folder, left); else inFlight.delete(folder);
            }
        };
    }

    return { maxBytes: limit, label, check, begin };
}
