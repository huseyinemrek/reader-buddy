// HTML, HTM, HTMLZ and ZIP books normalized to the exact shape of readEpub so the web reader uses one path.
import path from 'node:path/posix';
import { openZip } from './zip.mjs';
import { attribute, parseOpfMetadata, resolveCoverFromHtml, resolveZipPath, stripComments, textOf } from './epub.mjs';

const HTML_EXT = /\.(?:x?html?)$/iu;
const COVER_FILE = /(?:^|\/)cover\.(?:png|jpe?g|webp|gif|svg)$/iu;
const MAX_CONTENTS = 2000;

function decodeHtmlBytes(bytes) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
        return buffer.subarray(2).toString('utf16le');
    }
    if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
        const swapped = Buffer.from(buffer.subarray(2));
        swapped.swap16();
        return swapped.toString('utf16le');
    }
    if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
        return buffer.subarray(3).toString('utf8');
    }
    return buffer.toString('utf8');
}

function titleFromName(name) {
    return path.basename(String(name || '')).replace(/\.\w+$/u, '').replace(/[_-]+/gu, ' ').trim();
}

function extractHtmlInfo(html) {
    const withoutComments = stripComments(html);
    const cleaned = withoutComments.replace(/<(script|style)\b[\s\S]*?<\/\1>/giu, '');
    const htmlTag = /<html\b[^>]*>/iu.exec(withoutComments)?.[0] || '';
    const bodyTag = /<body\b[^>]*>/iu.exec(withoutComments)?.[0] || '';
    const title = textOf(/<title\b[^>]*>([\s\S]*?)<\/title>/iu.exec(withoutComments)?.[1] || '');
    const language = (attribute(htmlTag, 'lang') || attribute(htmlTag, 'xml:lang') || attribute(bodyTag, 'lang')).trim();
    const rawDir = (attribute(htmlTag, 'dir') || attribute(bodyTag, 'dir')).toLowerCase();
    const direction = rawDir === 'rtl' || rawDir === 'ltr' ? rawDir : 'default';
    const headings = [];
    for (const [, digit, attrs, inner] of cleaned.matchAll(/<h([1-3])\b([^>]*)>([\s\S]*?)<\/h\1>/giu)) {
        const label = textOf(inner);
        if (!label) continue;
        headings.push({ title: label, level: Number(digit), id: attribute(attrs, 'id') });
        if (headings.length >= MAX_CONTENTS) break;
    }
    return { title, language, direction, headings };
}

function orderHtmlEntries(names) {
    const isIndex = file => /^index\.x?html?$/iu.test(path.basename(file));
    return [...names].sort((a, b) => {
        const aDepth = a.split('/').length;
        const bDepth = b.split('/').length;
        const aIndex = isIndex(a) && aDepth === 1;
        const bIndex = isIndex(b) && bDepth === 1;
        if (aIndex !== bIndex) return aIndex ? -1 : 1;
        return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
    });
}

function findArchiveCover(zip, opfPath, opfMeta, chapters, get) {
    if (opfPath && opfMeta) {
        const opf = stripComments(get(opfPath));
        const items = new Map();
        for (const [tag] of opf.matchAll(/<(?:\w+:)?item\b[^>]*>/giu)) {
            const id = attribute(tag, 'id');
            const file = resolveZipPath(opfPath, attribute(tag, 'href'));
            if (id && file) items.set(id, { file, type: attribute(tag, 'media-type').toLowerCase(), properties: attribute(tag, 'properties').toLowerCase() });
        }
        const byProperty = [...items.values()].find(item => /\bcover-image\b/u.test(item.properties));
        const byId = opfMeta.coverId ? items.get(opfMeta.coverId) : null;
        for (const item of [byProperty, byId]) {
            if (item && zip.has(item.file) && (/^image\//iu.test(item.type) || /\.(?:png|jpe?g|webp|gif|svg)$/iu.test(item.file))) {
                return { file: item.file, bytes: null };
            }
        }
    }
    const namedCover = zip.names.find(name => COVER_FILE.test(name));
    if (namedCover) return { file: namedCover, bytes: null };
    if (chapters[0] && /cover/iu.test(chapters[0])) {
        const found = resolveCoverFromHtml(get(chapters[0]), chapters[0], name => zip.read(name));
        if (found) return found;
    }
    return { file: null, bytes: null };
}

function buildResult({ chapters, title, fallbackTitle, language, subject, direction, cover, read, text }) {
    const contents = [];
    const infos = chapters.map(file => extractHtmlInfo(text(file)));
    for (let chapter = 0; chapter < infos.length && contents.length < MAX_CONTENTS; chapter += 1) {
        for (const heading of infos[chapter].headings) {
            if (contents.length >= MAX_CONTENTS) break;
            contents.push({ title: heading.title, chapter, id: heading.id, level: heading.level });
        }
    }
    const first = infos[0] || { title: '', language: '', direction: 'default' };
    const pickedTitle = title || first.title || first.headings?.[0]?.title || fallbackTitle || '';
    const pickedDirection = direction && direction !== 'default' ? direction : first.direction;
    return {
        format: 'epub',
        title: pickedTitle,
        language: language || first.language,
        subject: subject || '',
        direction: pickedDirection,
        layout: 'reflowable',
        chapters,
        chapterMeta: chapters.map(file => ({ file, layout: 'reflowable', progression: pickedDirection, properties: '', missing: false })),
        contents,
        missing: [],
        cover,
        read,
        text
    };
}

/** Reads a standalone .html/.htm file or an .htmlz/.zip archive as an EPUB-shaped book object. */
export function readHtmlBook(bytes, name = '') {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const ext = path.extname(name).toLowerCase();
    const isArchive = ext === '.htmlz' || ext === '.zip' || (buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b);

    if (!isArchive) {
        const file = path.basename(name) && HTML_EXT.test(name) ? path.basename(name) : 'index.html';
        const decoded = decodeHtmlBytes(buffer);
        const normalized = Buffer.from(decoded, 'utf8');
        const matches = target => target === file || target.toLowerCase() === file.toLowerCase();
        return buildResult({
            chapters: [file],
            title: '',
            fallbackTitle: titleFromName(name),
            language: '',
            subject: '',
            direction: 'default',
            cover: null,
            read: target => matches(target) ? normalized : null,
            text: target => matches(target) ? decoded : ''
        });
    }

    const zip = openZip(buffer);
    const readDecoded = entryName => {
        const data = zip.read(entryName);
        return data ? decodeHtmlBytes(data) : '';
    };
    const htmlFiles = zip.names.filter(entry => HTML_EXT.test(entry) && !/(?:^|\/)(?:__MACOSX|\.[^/]*)/iu.test(entry));
    if (!htmlFiles.length) throw new Error('Arşivde HTML bulunamadı.');
    const chapters = orderHtmlEntries(htmlFiles);

    const opfPath = zip.names.find(entry => /\.opf$/iu.test(entry)) || '';
    const opfMeta = opfPath ? parseOpfMetadata(readDecoded(opfPath)) : null;
    const { file: cover, bytes: virtualCover } = findArchiveCover(zip, opfPath, opfMeta, chapters, readDecoded);

    const read = entryName => (cover && virtualCover && entryName === cover) ? virtualCover : zip.read(entryName);
    const text = entryName => (cover && virtualCover && entryName === cover) ? virtualCover.toString('utf8') : readDecoded(entryName);

    return buildResult({
        chapters,
        title: opfMeta?.title || '',
        fallbackTitle: titleFromName(name),
        language: opfMeta?.language || '',
        subject: opfMeta?.subject || '',
        direction: 'default',
        cover,
        read,
        text
    });
}
