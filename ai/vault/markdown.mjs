// Markdown frontmatter, wikilinks, slugification, Obsidian graph defaults, and ZIP packaging helpers.
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import { fold } from '../../reader-core/fold.js';

export const shortHash = value => createHash('sha256').update(String(value || '')).digest('hex').slice(0, 8);
export const slugify = (text, max = 44, fallback = 'note') => fold(text || fallback).replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, max) || fallback;

function yamlEscape(value) {
    if (value == null) return 'null';
    if (typeof value === 'boolean' || typeof value === 'number') return String(value);
    const clean = String(value).replace(/\r?\n/gu, ' ').trim();
    if (!clean) return '""';
    return /^[a-zA-Z0-9._/-]+$/u.test(clean) && !/^(?:true|false|null|yes|no)$/iu.test(clean) ? clean : JSON.stringify(clean);
}

export function frontmatter(fields) {
    const lines = ['---'];
    for (const [key, value] of Object.entries(fields)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
            const items = value.filter(item => item != null && String(item).trim() !== '');
            if (items.length) lines.push(`${key}: [${items.map(yamlEscape).join(', ')}]`);
        } else lines.push(`${key}: ${yamlEscape(value)}`);
    }
    return `${lines.join('\n')}\n---`;
}

function splitInlineList(inner) {
    const out = []; let cur = '', quote = '', esc = false;
    for (const ch of inner) {
        if (esc) { cur += ch; esc = false; continue; }
        if (quote && ch === '\\') { cur += ch; esc = true; continue; }
        if (quote) { cur += ch; if (ch === quote) quote = ''; continue; }
        if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
        if (ch === ',') { out.push(cur.trim()); cur = ''; continue; }
        cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

const yamlScalar = raw => {
    const s = String(raw || '').trim();
    if (!s || s === 'null' || s === '~') return null;
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?\d+(?:\.\d+)?$/u.test(s)) return Number(s);
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        if (s.startsWith('"')) try { return JSON.parse(s); } catch {}
        return s.slice(1, -1);
    }
    return s;
};

export function parseFrontmatter(markdown) {
    const text = String(markdown || ''), match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text);
    if (!match) return { data: {}, body: text };
    const data = {}; let arrayKey = null;
    for (const line of match[1].split(/\r?\n/u)) {
        const item = /^\s*-\s+(.*)$/u.exec(line);
        if (item && arrayKey) { data[arrayKey].push(yamlScalar(item[1])); continue; }
        arrayKey = null;
        const kv = /^([a-zA-Z0-9_-]+):\s*(.*)$/u.exec(line);
        if (!kv) continue;
        const [, key, raw] = kv, val = raw.trim();
        if (!val) { data[key] = []; arrayKey = key; }
        else if (val.startsWith('[') && val.endsWith(']')) { const inner = val.slice(1, -1).trim(); data[key] = inner ? splitInlineList(inner).map(yamlScalar) : []; }
        else data[key] = yamlScalar(val);
    }
    return { data, body: text.slice(match[0].length) };
}

export function extractWikilinks(markdown) {
    const text = String(markdown || '').replace(/```[\s\S]*?```/gu, '').replace(/`[^`\n]+`/gu, '');
    const links = [], seen = new Set();
    for (const match of text.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/gu)) {
        const target = match[1].trim(), alias = (match[2] || '').trim();
        if (!target || seen.has(target)) continue;
        seen.add(target);
        links.push({ target, alias: alias || target });
    }
    return links;
}

export const wikilink = (stem, label) => {
    const clean = String(label || '').replace(/[\r\n|\[\]]+/gu, ' ').trim();
    return clean ? `[[${stem}|${clean}]]` : `[[${stem}]]`;
};

export const defaultGraphJson = () => JSON.stringify({
    'collapse-filter': false, search: '', showTags: false, showAttachments: false, hideUnresolved: false, showOrphans: true,
    'collapse-color-groups': false, colorGroups: [{ query: 'path:books', color: { a: 1, rgb: 7834879 } }, { query: 'path:wiki', color: { a: 1, rgb: 6609362 } }],
    'collapse-display': false, showArrow: true, textFadeMultiplier: 0, nodeSizeMultiplier: 1.1, lineSizeMultiplier: 1,
    'collapse-forces': false, centerStrength: 0.5, repelStrength: 10, linkStrength: 1, linkDistance: 240
}, null, 2) + '\n';

export function zipEntries(entries) {
    const parts = [], directory = []; let offset = 0;
    for (const { name, data } of entries) {
        const raw = Buffer.from(data), body = zlib.deflateRawSync(raw, { level: 6 }), title = Buffer.from(name), crc = zlib.crc32(raw);
        const fields = Buffer.alloc(26);
        fields.writeUInt16LE(20, 0); fields.writeUInt16LE(0x0800, 2); fields.writeUInt16LE(8, 4); fields.writeUInt16LE(0x5a21, 8);
        fields.writeUInt32LE(crc, 10); fields.writeUInt32LE(body.length, 14); fields.writeUInt32LE(raw.length, 18); fields.writeUInt16LE(title.length, 22);
        const tail = Buffer.alloc(14);
        tail.writeUInt32LE(offset, 10);
        parts.push(Buffer.from('PK\x03\x04'), fields, title, body);
        directory.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), fields, tail, title);
        offset += 30 + title.length + body.length;
    }
    const central = Buffer.concat(directory), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, central, end]);
}
