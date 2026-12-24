// The engine against real files whose text is known. The files stay out of git (ocr-tests/); without them these are skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { convertPdf } from '../document/convert.mjs';

const at = name => new URL(`../../ocr-tests/${name}`, import.meta.url), letters = text => text.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '');
const said = blocks => letters(blocks.map(block => [block.marker, block.inlines, ...(block.rows?.flat() || []), block.caption, block.number].flat().map(run => run?.text ?? run ?? '').join('') + (typeof block.text === 'string' ? block.text : '')).join(''));
/** Share of the known text's three-letter pieces that the document holds. */
const share = (want, got) => { const pieces = Array.from({ length: want.length - 2 }, (_, i) => want.slice(i, i + 3)); return pieces.filter(piece => got.includes(piece)).length / pieces.length; };
const pages = (file, key) => { if (file.endsWith('.txt')) return fs.readFileSync(at(file), 'utf8'); const truth = JSON.parse(fs.readFileSync(at(file), 'utf8')); return (key ? truth[key] : truth).map(page => page.text ?? page.lines?.map(line => line.text).join('') ?? page).join(''); };

for (const [name, file, truth, key, least] of [
    ['vertical writing', 'vertical/vertical-vector.pdf', 'vertical/truth.json', null, 0.95], ['a scan of vertical writing', 'vertical/vertical-scanned-metinli-h19.pdf', 'vertical/truth.json', null, 0.93],
    ['letters lying on their side', 'vertical/sideways/scanned-metinli.pdf', 'vertical/sideways/truth.txt', null, 0.98], ['tilted pages and angled labels', 'tilted/tilted-vector.pdf', 'tilted/truth.json', null, 0.98],
    ...[['Hebrew', 'heb'], ['Georgian', 'kat'], ['Armenian', 'hye'], ['Amharic', 'amh']].map(([language, code]) => [language, `scripts/${code}-vector.pdf`, 'scripts/truth.json', code, 0.97])
]) test(name, { skip: !fs.existsSync(at(file)), concurrency: true }, async () => {
    const { document } = await convertPdf(fs.readFileSync(at(file)), { figures: false });
    const found = share(letters(pages(truth, key)), said(document.blocks));
    assert.ok(found >= least, `${(found * 100).toFixed(1)}% of the text`);
});
