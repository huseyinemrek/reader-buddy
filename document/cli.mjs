// node document/cli.mjs book.pdf out-folder [from] [to]: the document, its pictures and a page to look at.
import fs from 'node:fs/promises';
import path from 'node:path';
import { convertPdf } from './convert.mjs';
import { documentHtml, escape } from './html.mjs';
import { toEpub } from './epub.mjs';

const [file, folder, from = 1, to = Infinity] = process.argv.slice(2);
if (!file || !folder) { console.error('node document/cli.mjs book.pdf out-folder [from] [to]'); process.exit(2); }
const started = performance.now();
const { document, images } = await convertPdf(await fs.readFile(file), { from: Number(from), to: Number(to) });
await fs.mkdir(folder, { recursive: true });
for (const [id, image] of images) await fs.writeFile(path.join(folder, `${id}.${image.type}`), image.data);
await fs.writeFile(path.join(folder, 'document.json'), JSON.stringify(document));
const css = await fs.readFile(new URL('./document.css', import.meta.url), 'utf8');
await fs.writeFile(path.join(folder, 'index.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(path.basename(file))}</title><style>${css}
body { margin: 0; background: #fbf8f1; color: #26221c; } main { max-width: 38em; margin: 0 auto; padding: 3em 1.4em; font: 19px/1.6 Georgia, "Liberation Serif", serif; }</style>
<main class="document" style="--indent: ${document.measures.indent}em; --paragraph: ${document.measures.space}em">${documentHtml(document.blocks, { usualSpace: document.measures.space, image: block => `${block.id}.${images.get(block.id).type}`, pageWidth: page => document.pages[page - Number(from)].width })}</main>`);
const name = path.basename(file, path.extname(file));
if (Number(from) === 1) await fs.writeFile(path.join(folder, `${name}.epub`), toEpub({ document, images }, { id: `urn:ink-reader:${name}`, title: document.title || name }));
const kinds = {};
for (const block of document.blocks) kinds[block.type] = (kinds[block.type] || 0) + 1;
console.log(JSON.stringify({ pages: document.pages.length, seconds: +((performance.now() - started) / 1000).toFixed(2), ...document.measures, kinds, memoryMB: Math.round(process.memoryUsage().rss / 1e6) }));
