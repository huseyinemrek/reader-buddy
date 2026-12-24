// Reading a zip file (an EPUB, HTMLZ or ZIP book): its names, and one entry's bytes with zip-bomb and path guards.
import zlib from 'node:zlib';

const MAX_ENTRIES = 50000;
const MAX_ENTRY_BYTES = 128 * 1024 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_RATIO = 100;
const RATIO_FLOOR = 1024 * 1024;
const MAX_COMMENT = 65535;
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function safeZipPath(name) {
    if (typeof name !== 'string' || !name || name.length > 2048) return false;
    const valid = value => !/^[\\/]|[\\:\u0000-\u001f]/u.test(value) && !value.split('/').some(part => part === '..' || part === '.');
    if (!valid(name)) return false;
    try { return valid(decodeURIComponent(name)); } catch { return true; }
}

function checkRatio(compressed, uncompressed) {
    if (uncompressed > RATIO_FLOOR && uncompressed > Math.max(1, compressed) * MAX_RATIO) {
        throw new Error('Arşiv sıkıştırma oranı güvenlik sınırını aştı.');
    }
}

export function openZip(bytes) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const earliest = Math.max(0, buffer.length - 22 - MAX_COMMENT);
    let end = buffer.length - 22;
    while (end >= earliest && buffer.readUInt32LE(end) !== EOCD) end -= 1;
    if (end < earliest || buffer.readUInt32LE(end) !== EOCD) throw new Error('Bu dosya geçerli bir ZIP arşivi değil.');

    const count = buffer.readUInt16LE(end + 10);
    if (count > MAX_ENTRIES) throw new Error('Arşivde çok fazla dosya var.');

    const entries = new Map();
    const lowered = new Map();
    let declaredTotal = 0;

    for (let i = 0, at = buffer.readUInt32LE(end + 16); i < count; i += 1) {
        if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== CENTRAL) break;
        const method = buffer.readUInt16LE(at + 10);
        const compressed = buffer.readUInt32LE(at + 20);
        const full = buffer.readUInt32LE(at + 24);
        const nameLength = buffer.readUInt16LE(at + 28);
        const extraLength = buffer.readUInt16LE(at + 30);
        const commentLength = buffer.readUInt16LE(at + 32);
        const localAt = buffer.readUInt32LE(at + 42);
        if (at + 46 + nameLength + extraLength + commentLength > buffer.length) throw new Error('Arşiv dizini bozuk.');
        const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
        at += 46 + nameLength + extraLength + commentLength;
        if (!name || name.endsWith('/') || !safeZipPath(name)) continue;
        if (full > MAX_ENTRY_BYTES) throw new Error('Arşivdeki bir dosya boyut sınırını aştı.');
        checkRatio(compressed, full);
        declaredTotal += full;
        if (declaredTotal > MAX_TOTAL_BYTES) throw new Error('Arşiv toplam boyut sınırını aştı.');
        entries.set(name, { method, size: compressed, full, at: localAt });
        if (!lowered.has(name.toLowerCase())) lowered.set(name.toLowerCase(), name);
    }

    let totalRead = 0;
    const counted = new Set();

    const findEntry = name => {
        if (entries.has(name)) return name;
        const lower = typeof name === 'string' ? lowered.get(name.toLowerCase()) : undefined;
        if (lower) return lower;
        try {
            const decoded = decodeURIComponent(name);
            if (entries.has(decoded)) return decoded;
            return lowered.get(decoded.toLowerCase()) || null;
        } catch { return null; }
    };

    return {
        names: [...entries.keys()],
        has: name => Boolean(findEntry(name)),
        read(name) {
            const resolved = findEntry(name);
            if (!resolved) return null;
            const entry = entries.get(resolved);
            if (entry.at + 30 > buffer.length || buffer.readUInt32LE(entry.at) !== LOCAL) return null;
            const from = entry.at + 30 + buffer.readUInt16LE(entry.at + 26) + buffer.readUInt16LE(entry.at + 28);
            if (from + entry.size > buffer.length) return null;
            const body = buffer.subarray(from, from + entry.size);
            if (entry.method !== 0 && entry.method !== 8) return null;

            const remaining = MAX_TOTAL_BYTES - totalRead;
            const limit = Math.min(MAX_ENTRY_BYTES, counted.has(resolved) ? MAX_ENTRY_BYTES : remaining);
            let output;
            if (entry.method === 0) {
                if (body.length > limit) throw new Error('Arşiv boyutu sınırını aştı.');
                output = body;
            } else {
                try {
                    output = zlib.inflateRawSync(body, { maxOutputLength: Math.max(0, limit) });
                } catch (error) {
                    if (error.code === 'ERR_BUFFER_TOO_LARGE') throw new Error('Arşiv boyutu sınırını aştı.');
                    throw error;
                }
            }
            // Recheck against actual inflated bytes in case the header lied about uncompressed size.
            checkRatio(entry.size, output.length);
            if (!counted.has(resolved)) {
                totalRead += output.length;
                counted.add(resolved);
                if (totalRead > MAX_TOTAL_BYTES) throw new Error('Arşiv toplam boyut sınırını aştı.');
            }
            return output;
        }
    };
}
