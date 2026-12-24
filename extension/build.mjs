// Copies shared reader modules (aloud, spoken, text, fold, ui, bridge, api, i18n, words) and pdfjs-dist into
// extension/core/ for unpacked development, and builds the installable /reader-extension.zip in memory.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import path from 'node:path';
import zlib from 'node:zlib';

const deflateRawAsync = promisify(zlib.deflateRaw);
const extensionDir = fileURLToPath(new URL('./', import.meta.url));
const READER_CORE_DIR = fileURLToPath(new URL('../reader-core/', import.meta.url));
const FRONTEND_SRC_DIR = fileURLToPath(new URL('../frontend/src/', import.meta.url));
const SHARED_SOURCES = [
    { from: READER_CORE_DIR, files: ['aloud.js', 'spoken.js', 'text.js', 'fold.js', 'ui.js', 'bridge.js'] },
    { from: path.join(FRONTEND_SRC_DIR, 'services'), files: ['api.js'] },
    { from: path.join(FRONTEND_SRC_DIR, 'i18n'), files: ['index.js'], names: ['i18n.js'] },
    { from: path.join(FRONTEND_SRC_DIR, 'i18n/words'), files: ['tr.js', 'en.js'], to: 'words/' }
];
const SHARED_FILES = SHARED_SOURCES.flatMap(({ from, files, names = files, to = '' }) =>
    files.map((file, i) => ({ file: `${to}${names[i]}`, full: path.join(from, file) }))
);
// Rewrites monorepo-relative imports so bundled modules resolve cleanly inside flat extension/core/.
const CORE_IMPORT_REWRITES = {
    'aloud.js': [['../frontend/src/i18n/index.js', './i18n.js']],
    'ui.js': [['../frontend/src/services/api.js', './api.js']],
    'i18n.js': [['../services/api.js', './api.js']],
    'api.js': [['../i18n/index.js', './i18n.js']]
};
const rewriteCoreImports = (file, buffer) => {
    const rules = CORE_IMPORT_REWRITES[file];
    if (!rules) return buffer;
    let text = buffer.toString('utf8');
    for (const [from, to] of rules) text = text.replaceAll(from, to);
    return Buffer.from(text, 'utf8');
};
const EXCLUDED = new Set(['build.mjs', '_metadata', 'core']);
const ZIP_FOLDER = 'reader-extension';
const WEB_MODULES = SHARED_FILES.map(entry => entry.file);
const ICON_SIZES = [16, 32, 48, 128];

function resolvePdfjsDir() {
    try {
        return path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
    } catch {
        return null;
    }
}

function pdfjsEntries(pdfjsDir) {
    if (!pdfjsDir) return [];
    const entries = [];
    for (const [sub, target] of [['build/pdf.mjs', 'core/libs/pdf.mjs'], ['build/pdf.worker.mjs', 'core/libs/pdf.worker.mjs']]) {
        const full = path.join(pdfjsDir, sub);
        if (existsSync(full)) entries.push({ name: target, full });
    }
    for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
        const full = path.join(pdfjsDir, dir);
        if (existsSync(full)) entries.push(...walkDir(full, `core/libs/${dir}/`));
    }
    return entries;
}

function walkDir(dir, prefix = '', excludeTop = null) {
    const files = [];
    for (const name of readdirSync(dir).sort()) {
        if (name.startsWith('.') || (!prefix && excludeTop?.has(name))) continue;
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) files.push(...walkDir(full, `${prefix}${name}/`));
        else files.push({ name: `${prefix}${name}`, full });
    }
    return files;
}

function pngChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0, 0);
    return Buffer.concat([len, body, crc]);
}

/** Generates a crisp orange circle + white headphones PNG icon of `size`×`size` without external assets. */
function makeIconPng(size) {
    const raw = Buffer.alloc(size * (1 + size * 4));
    const c = (size - 1) / 2, r = size * 0.46;
    for (let y = 0; y < size; y++) {
        const row = y * (1 + size * 4);
        raw[row] = 0;
        for (let x = 0; x < size; x++) {
            const dx = x - c, dy = y - c, dist = Math.hypot(dx, dy);
            const at = row + 1 + x * 4;
            if (dist > r) continue;
            const nx = dx / r, ny = dy / r;
            const arc = ny <= 0.15 && Math.abs(Math.hypot(nx, ny + 0.02) - 0.52) < 0.13;
            const cup = ny >= 0.02 && ny <= 0.52 && Math.abs(Math.abs(nx) - 0.54) < 0.15;
            if (arc || cup) { raw[at] = 255; raw[at + 1] = 255; raw[at + 2] = 255; raw[at + 3] = 255; }
            else { raw[at] = 255; raw[at + 1] = Math.round(148 - (ny + 1) * 28); raw[at + 2] = 24; raw[at + 3] = 255; }
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', zlib.deflateSync(raw)),
        pngChunk('IEND', Buffer.alloc(0))
    ]);
}

function collectExtensionSources() {
    const files = walkDir(extensionDir, '', EXCLUDED).map(entry => ({ ...entry, data: null }));
    const names = new Set(files.map(entry => entry.name));
    for (const { file, full } of SHARED_FILES) {
        files.push({ name: `core/${file}`, full, data: null, coreFile: file });
    }
    for (const entry of pdfjsEntries(resolvePdfjsDir())) {
        files.push({ ...entry, data: null });
    }
    for (const size of ICON_SIZES) {
        const name = `icons/${size}.png`;
        if (!names.has(name)) files.push({ name, full: null, data: makeIconPng(size) });
    }
    return files.sort((a, b) => a.name.localeCompare(b.name));
}

/** Copies shared web modules, pdfjs-dist, and icons into extension/core/ for unpacked browser loading. */
export function buildExtension() {
    const target = path.join(extensionDir, 'core');
    rmSync(target, { recursive: true, force: true });
    mkdirSync(path.join(target, 'words'), { recursive: true });
    for (const { file, full } of SHARED_FILES) {
        const dest = path.join(target, file);
        mkdirSync(path.dirname(dest), { recursive: true });
        if (CORE_IMPORT_REWRITES[file]) writeFileSync(dest, rewriteCoreImports(file, readFileSync(full)));
        else copyFileSync(full, dest);
    }
    const pdfjsDir = resolvePdfjsDir();
    if (pdfjsDir) {
        mkdirSync(path.join(target, 'libs'), { recursive: true });
        for (const [sub, dest] of [['build/pdf.mjs', 'libs/pdf.mjs'], ['build/pdf.worker.mjs', 'libs/pdf.worker.mjs']]) {
            const full = path.join(pdfjsDir, sub);
            if (existsSync(full)) copyFileSync(full, path.join(target, dest));
        }
        for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
            const full = path.join(pdfjsDir, dir);
            if (existsSync(full)) cpSync(full, path.join(target, 'libs', dir), { recursive: true });
        }
    }
    const iconsDir = path.join(extensionDir, 'icons');
    mkdirSync(iconsDir, { recursive: true });
    for (const size of ICON_SIZES) {
        const file = path.join(iconsDir, `${size}.png`);
        if (!existsSync(file)) writeFileSync(file, makeIconPng(size));
    }
    return WEB_MODULES;
}

function assembleZip(compressedEntries) {
    const local = [], central = [];
    let offset = 0;
    for (const { name, data, body, stored } of compressedEntries) {
        const nameBytes = Buffer.from(name, 'utf8'), crc = zlib.crc32(data);
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(0x0800, 6);
        header.writeUInt16LE(stored ? 0 : 8, 8);
        header.writeUInt16LE(0, 10);
        header.writeUInt16LE(0x21, 12);
        header.writeUInt32LE(crc, 14);
        header.writeUInt32LE(body.length, 18);
        header.writeUInt32LE(data.length, 22);
        header.writeUInt16LE(nameBytes.length, 26);
        local.push(header, nameBytes, body);

        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(20, 4);
        entry.writeUInt16LE(20, 6);
        entry.writeUInt16LE(0x0800, 8);
        entry.writeUInt16LE(stored ? 0 : 8, 10);
        entry.writeUInt16LE(0, 12);
        entry.writeUInt16LE(0x21, 14);
        entry.writeUInt32LE(crc, 16);
        entry.writeUInt32LE(body.length, 20);
        entry.writeUInt32LE(data.length, 24);
        entry.writeUInt16LE(nameBytes.length, 28);
        entry.writeUInt32LE(offset, 42);
        central.push(entry, nameBytes);
        offset += header.length + nameBytes.length + body.length;
    }
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(compressedEntries.length, 8);
    end.writeUInt16LE(compressedEntries.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, ...central, end]);
}

/** Builds the installable zip in memory without mutating extension/core/ on disk. */
export async function buildExtensionZipAsync() {
    const sources = collectExtensionSources();
    const compressed = await Promise.all(sources.map(async ({ name, full, data: inline, coreFile }) => {
        const raw = inline ?? await readFile(full);
        const data = coreFile ? rewriteCoreImports(coreFile, raw) : raw;
        const deflated = await deflateRawAsync(data, { level: 9 });
        const stored = deflated.length >= data.length;
        return { name: `${ZIP_FOLDER}/${name}`, data, body: stored ? data : deflated, stored };
    }));
    return assembleZip(compressed);
}

/** Synchronous variant for CLI usage: updates extension/core/ and returns the zip buffer. */
export function buildExtensionZip() {
    buildExtension();
    const sources = collectExtensionSources();
    const compressed = sources.map(({ name, full, data: inline, coreFile }) => {
        const raw = inline ?? readFileSync(full);
        const data = coreFile ? rewriteCoreImports(coreFile, raw) : raw;
        const deflated = zlib.deflateRawSync(data, { level: 9 });
        const stored = deflated.length >= data.length;
        return { name: `${ZIP_FOLDER}/${name}`, data, body: stored ? data : deflated, stored };
    });
    return assembleZip(compressed);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const zipArg = process.argv.slice(2).find(arg => arg.startsWith('--zip='))?.slice(6);
    if (zipArg) {
        const archive = buildExtensionZip();
        writeFileSync(zipArg, archive);
        console.log(`${zipArg}: ${(archive.length / 1024 / 1024).toFixed(1)} MB`);
    } else {
        console.log(`extension/core: ${buildExtension().join(', ')}`);
    }
}
