// What a reader needs of an EPUB: its chapters, contents, cover (including SVG), layout, direction and missing entries.
import path from 'node:path/posix';
import { openZip } from './zip.mjs';

const IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|svg)$/iu;
const HTML_EXT = /\.(?:x?html?)$/iu;
const VIRTUAL_COVER = '__cover__.svg';

export const stripComments = value => String(value || '').replace(/<!--[\s\S]*?-->/gu, '');

export function attribute(tag, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const match = new RegExp(`(?:^|[\\s<])${escaped}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'iu').exec(tag);
    return match ? (match[2] ?? match[3] ?? match[4] ?? '') : '';
}

export function decodeEntities(value) {
    return String(value || '')
        .replace(/&#(x?)([\da-f]+);/giu, (whole, hex, code) => {
            const point = parseInt(code, hex ? 16 : 10);
            return point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
        })
        .replace(/&(amp|lt|gt|quot|apos|nbsp);/giu, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[name.toLowerCase()]);
}

export const textOf = value => decodeEntities(String(value || '').replace(/<[^>]+>/gu, '')).replace(/\s+/gu, ' ').trim();

export function safeDecode(value) {
    try { return decodeURIComponent(value); } catch { return value; }
}

export function resolveZipPath(base, href) {
    const clean = safeDecode(String(href || '').split(/[?#]/u)[0]);
    if (!clean) return '';
    const joined = base ? path.join(path.dirname(base), clean) : clean;
    return path.normalize(joined).replace(/^\/+/u, '');
}

function sanitizeSvg(svg) {
    let cleaned = svg
        .replace(/<(script|foreignObject)\b[\s\S]*?<\/\1>/giu, '')
        .replace(/<(script|foreignObject)\b[^>]*\/>/giu, '')
        .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu, '')
        .replace(/\s(?:href|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/giu, '');
    if (!/\bxmlns\s*=/iu.test(cleaned.slice(0, cleaned.indexOf('>') + 1))) {
        cleaned = cleaned.replace(/^<svg\b/iu, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    return cleaned;
}

/** Extracts either a referenced image path or an inline SVG from an XHTML cover wrapper. */
export function resolveCoverFromHtml(html, base, read) {
    const cleaned = stripComments(html);
    for (const [tag] of cleaned.matchAll(/<(?:[\w-]+:)?(?:image|img)\b[^>]*>/giu)) {
        const href = attribute(tag, 'xlink:href') || attribute(tag, 'href') || attribute(tag, 'src');
        if (!href || /^(?:data:|https?:)/iu.test(href)) continue;
        const target = resolveZipPath(base, href);
        if (target && IMAGE_EXT.test(target) && read(target)) return { file: target, bytes: null };
    }
    const svgMatch = /<(?:[\w-]+:)?svg\b[\s\S]*?<\/(?:[\w-]+:)?svg>/iu.exec(cleaned);
    if (svgMatch) return { file: VIRTUAL_COVER, bytes: Buffer.from(sanitizeSvg(svgMatch[0]), 'utf8') };
    return null;
}

export function parseOpfMetadata(opf) {
    const cleaned = stripComments(opf);
    const title = textOf(/<(?:\w+:)?title\b[^>]*>([\s\S]*?)<\/(?:\w+:)?title>/iu.exec(cleaned)?.[1] || '');
    const language = textOf(/<(?:\w+:)?language\b[^>]*>([\s\S]*?)<\/(?:\w+:)?language>/iu.exec(cleaned)?.[1] || '');
    const subject = [...cleaned.matchAll(/<(?:\w+:)?subject\b[^>]*>([\s\S]*?)<\/(?:\w+:)?subject>/giu)]
        .slice(0, 5)
        .map(match => textOf(match[1]).slice(0, 200))
        .filter(Boolean)
        .join(' ');
    const metas = [...cleaned.matchAll(/<(?:\w+:)?meta\b[^>]*>/giu)].map(([tag]) => tag);
    const layoutMeta = [...cleaned.matchAll(/<(?:\w+:)?meta\b[^>]*property\s*=\s*["']rendition:layout["'][^>]*>([\s\S]*?)<\/(?:\w+:)?meta>/giu)]
        .find(([tag]) => !/\brefines\s*=/iu.test(tag));
    const layout = textOf(layoutMeta?.[1] || '') === 'pre-paginated' ? 'pre-paginated' : 'reflowable';
    const coverMeta = metas.find(tag => attribute(tag, 'name').toLowerCase() === 'cover');
    const coverId = coverMeta ? attribute(coverMeta, 'content') : '';
    return { title, language, subject, layout, coverId };
}

function findRootOpf(zip, get) {
    const container = stripComments(get('META-INF/container.xml'));
    const rootTag = /<(?:\w+:)?rootfile\b[^>]*>/iu.exec(container)?.[0] || '';
    const fullPath = safeDecode(attribute(rootTag, 'full-path')).replace(/^\/+/u, '');
    if (fullPath && zip.has(fullPath)) return fullPath;
    return zip.names.find(name => /\.opf$/iu.test(name)) || '';
}

function parseNavContents(html, navFile, add) {
    const cleaned = stripComments(html);
    const navMatch = /<nav\b[^>]*(?:epub:type|role|type)\s*=\s*["'][^"']*\b(?:doc-)?toc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/iu.exec(cleaned);
    if (!navMatch) return;
    let level = 0;
    for (const [, open, close, attrs, inner] of navMatch[1].matchAll(/<(ol)\b[^>]*>|<\/(ol)>|<a\b([^>]*)>([\s\S]*?)<\/a>/giu)) {
        if (open) level += 1;
        else if (close) level = Math.max(0, level - 1);
        else add(textOf(inner), navFile, attribute(attrs, 'href'), Math.max(1, level));
    }
}

function parseNcxContents(xml, ncxFile, add) {
    const cleaned = stripComments(xml);
    let level = 0;
    let title = '';
    for (const [tag, open, close, label] of cleaned.matchAll(/<(navPoint)\b[^>]*>|<\/(navPoint)>|<text\b[^>]*>([\s\S]*?)<\/text>|<content\b[^>]*>/giu)) {
        if (open) level += 1;
        else if (close) level = Math.max(0, level - 1);
        else if (label !== undefined) title = textOf(label);
        else if (level) add(title, ncxFile, attribute(tag, 'src'), level);
    }
}

export function readEpub(bytes) {
    const zip = openZip(bytes);
    const get = name => zip.read(name)?.toString('utf8') || '';
    const root = findRootOpf(zip, get);
    const opf = stripComments(get(root));
    if (!opf) throw new Error('Bu EPUB dosyasının içeriği okunamadı.');

    const { title, language, subject, layout: packageLayout, coverId } = parseOpfMetadata(opf);
    const items = new Map();
    for (const [tag] of opf.matchAll(/<(?:\w+:)?item\b[^>]*>/giu)) {
        const id = attribute(tag, 'id');
        const file = resolveZipPath(root, attribute(tag, 'href'));
        if (!id || !file) continue;
        items.set(id, {
            id,
            file,
            type: attribute(tag, 'media-type').toLowerCase(),
            properties: attribute(tag, 'properties').toLowerCase()
        });
    }

    const spineTag = /<(?:\w+:)?spine\b[^>]*>/iu.exec(opf)?.[0] || '';
    const progression = attribute(spineTag, 'page-progression-direction').toLowerCase();
    const direction = progression === 'rtl' || progression === 'ltr' ? progression : 'default';

    const chapters = [];
    const chapterMeta = [];
    const missing = [];
    const isChapterItem = item => item && (/x?html/iu.test(item.type) || HTML_EXT.test(item.file));

    for (const [tag] of opf.matchAll(/<(?:\w+:)?itemref\b[^>]*>/giu)) {
        const idref = attribute(tag, 'idref');
        const item = items.get(idref);
        if (!item) {
            if (idref) missing.push(idref);
            continue;
        }
        if (!isChapterItem(item)) continue;
        const props = `${item.properties} ${attribute(tag, 'properties').toLowerCase()}`.trim();
        const itemLayout = /\brendition:layout-pre-paginated\b/u.test(props)
            ? 'pre-paginated'
            : /\brendition:layout-reflowable\b/u.test(props)
                ? 'reflowable'
                : packageLayout;
        const absent = !zip.has(item.file);
        if (absent) missing.push(item.file);
        chapters.push(item.file);
        chapterMeta.push({ file: item.file, layout: itemLayout, progression: direction, properties: props, missing: absent });
    }

    if (!chapters.length) {
        for (const name of zip.names) {
            if (HTML_EXT.test(name)) {
                chapters.push(name);
                chapterMeta.push({ file: name, layout: packageLayout, progression: direction, properties: '', missing: false });
            }
        }
    }

    const chapterIndex = new Map(chapters.map((file, i) => [file.toLowerCase(), i]));
    const contents = [];
    const add = (label, base, href, level) => {
        if (!label || !href) return;
        const file = resolveZipPath(base, href);
        const chapter = chapterIndex.get(file.toLowerCase());
        if (chapter === undefined) return;
        const fragment = href.includes('#') ? safeDecode(href.slice(href.indexOf('#') + 1)) : '';
        contents.push({ title: label, chapter, id: fragment, level });
    };

    const nav = [...items.values()].find(item => /\bnav\b/u.test(item.properties));
    const ncx = [...items.values()].find(item => /dtbncx/u.test(item.type) || /\.ncx$/iu.test(item.file));
    if (nav) parseNavContents(get(nav.file), nav.file, add);
    if (!contents.length && ncx) parseNcxContents(get(ncx.file), ncx.file, add);

    // Resolve cover: manifest image (including SVG), guide cover page, or inline SVG inside XHTML cover.
    let virtualCover = null;
    const isImageItem = item => item && (/^image\//iu.test(item.type) || IMAGE_EXT.test(item.file));
    const byProperty = [...items.values()].find(item => /\bcover-image\b/u.test(item.properties));
    const byMeta = coverId ? (items.get(coverId) || [...items.values()].find(item => item.file.toLowerCase().endsWith(coverId.toLowerCase()))) : null;
    let cover = isImageItem(byProperty) ? byProperty.file : isImageItem(byMeta) ? byMeta.file : null;
    if (cover && !zip.has(cover)) cover = null;

    if (!cover) {
        const guideCover = [...opf.matchAll(/<(?:\w+:)?reference\b[^>]*>/giu)]
            .map(([tag]) => tag)
            .find(tag => attribute(tag, 'type').toLowerCase() === 'cover');
        const candidateHtml = [
            byMeta && HTML_EXT.test(byMeta.file) ? byMeta.file : '',
            guideCover ? resolveZipPath(root, attribute(guideCover, 'href')) : '',
            chapters[0] && /cover/iu.test(chapters[0]) ? chapters[0] : ''
        ].filter(Boolean);
        for (const pageFile of candidateHtml) {
            const found = resolveCoverFromHtml(get(pageFile), pageFile, name => zip.read(name));
            if (found) {
                cover = found.file;
                virtualCover = found.bytes;
                break;
            }
        }
    }

    const read = name => (name === VIRTUAL_COVER && virtualCover) ? virtualCover : zip.read(name);
    const readText = name => read(name)?.toString('utf8') || '';
    return {
        format: 'epub',
        title,
        language,
        subject,
        direction,
        layout: packageLayout,
        chapters,
        chapterMeta,
        contents,
        missing,
        cover,
        read,
        text: readText
    };
}
