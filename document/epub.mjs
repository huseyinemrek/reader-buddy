// The document as an EPUB 3: one file per chapter of its contents, the pictures and the page numbers of the source.
import { joinPages } from './scan/build.mjs';
import zlib from 'node:zlib';
import fs from 'node:fs';
import { documentHtml, escape } from './html.mjs';
import { fontCss } from './fonts.mjs';

const CSS = fs.readFileSync(new URL('./document.css', import.meta.url), 'utf8');

function zip(entries) {
    const parts = [], directory = [];
    let offset = 0;
    for (const { name, data, store } of entries) {
        const raw = Buffer.from(data), body = store ? raw : zlib.deflateRawSync(raw), title = Buffer.from(name), crc = zlib.crc32(raw);
        const fields = Buffer.alloc(26);   // what the local and the central header share
        fields.writeUInt16LE(20, 0); fields.writeUInt16LE(0x0800, 2); fields.writeUInt16LE(store ? 0 : 8, 4); fields.writeUInt16LE(0x5a21, 8);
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

const xhtml = (title, body, language) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${language}" xml:lang="${language}">
<head><title>${escape(title)}</title><link rel="stylesheet" type="text/css" href="book.css"/></head>
<body>${body}</body></html>`;

export function toEpub({ document: { blocks: printed, ...rest }, images, fonts = [] }, { id, title = rest.title || 'Kitap', author = '', language = 'und', contentsTitle = 'İçindekiler', modified = new Date() } = {}) {
    const document = { ...rest, blocks: joinPages(printed) };
    // A chapter starts where the contents say so at their first level that names more than one place.
    const levels = [1, 2, 3, 4].map(level => document.contents.filter(entry => entry.level <= level).length);
    const depth = Math.max(1, levels.findIndex(count => count > 1) + 1);
    const starts = new Set(document.contents.filter(entry => entry.level <= depth).map(entry => entry.block));
    const chapters = [], grids = new Map();
    for (const block of document.blocks) {
        if (block.grid) grids.set(block.colGroup, block.grid);
        if (!chapters.length || starts.has(block.id)) chapters.push([]);
        chapters.at(-1).push(block);
    }
    const file = index => `chapter-${index + 1}.xhtml`, home = new Map(), pageHome = new Map();
    chapters.forEach((blocks, index) => { for (const block of blocks) { home.set(block.id, file(index)); if (!pageHome.has(block.page)) pageHome.set(block.page, `${file(index)}#${block.id}`); } });
    const picture = block => `images/${block.id}.${images.get(block.id).type}`;
    const files = chapters.map((blocks, index) => ({ name: `EPUB/${file(index)}`, data: xhtml(document.contents.find(entry => entry.block === blocks[0].id)?.title || title,
        `<section class="document">${documentHtml(blocks, { usualSpace: document.measures.space, image: picture, link: page => pageHome.get(page) || '', grids })}</section>`, language) }));
    const contents = (document.contents.length ? document.contents : [{ title, block: document.blocks[0]?.id }]).filter(entry => home.has(entry.block));
    const nav = `<nav epub:type="toc"><h1>${escape(contentsTitle)}</h1><ol>${contents.map(entry => `<li><a href="${home.get(entry.block)}#${entry.block}">${escape(entry.title)}</a></li>`).join('')}</ol></nav>
<nav epub:type="page-list" hidden="hidden"><ol>${[...pageHome].map(([page, href]) => `<li><a href="${href}">${page}</a></li>`).join('')}</ol></nav>`;
    const shown = document.blocks.filter(block => images.has(block.id));
    const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${escape(id)}</dc:identifier><dc:title>${escape(title)}</dc:title><dc:language>${language}</dc:language>
${author ? `<dc:creator>${escape(author)}</dc:creator>` : ''}<meta property="dcterms:modified">${modified.toISOString().slice(0, 19)}Z</meta></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="book.css" media-type="text/css"/>
${files.map(({ data }, index) => `<item id="c${index + 1}" href="${file(index)}" media-type="application/xhtml+xml"${data.includes('<math') ? ' properties="mathml"' : ''}/>`).join('\n')}
${shown.map(block => `<item id="i-${block.id}" href="${picture(block)}" media-type="image/${images.get(block.id).type}"/>`).join('\n')}
${fonts.map(({ file }) => `<item id="${file}" href="fonts/${file}" media-type="font/otf"/>`).join('\n')}</manifest>
<spine>${chapters.map((_, index) => `<itemref idref="c${index + 1}"/>`).join('')}</spine></package>`;
    return zip([
        { name: 'mimetype', data: 'application/epub+zip', store: true },
        { name: 'META-INF/container.xml', data: '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
        { name: 'EPUB/package.opf', data: opf }, { name: 'EPUB/nav.xhtml', data: xhtml(contentsTitle, nav, language) }, { name: 'EPUB/book.css', data: `${CSS}\n${fontCss(fonts, { at: 'fonts', scope: '.document', rest: 'serif' })}\n.document { --paragraph: ${document.measures.space || 0}em; }` }, ...files,
        ...fonts.map(({ file, data }) => ({ name: `EPUB/fonts/${file}`, data })),
        ...shown.map(block => ({ name: `EPUB/${picture(block)}`, data: images.get(block.id).data, store: true }))
    ]);
}
