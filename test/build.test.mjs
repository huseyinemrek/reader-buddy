// A PDF's own words as a document: what they are is told from their places, sizes, fonts and the lines drawn around them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { convertPdf } from '../document/convert.mjs';
import { joinPages } from '../document/scan/build.mjs';
import { makePdf } from './helpers.mjs';

const text = block => (block.inlines || []).map(run => run.text).join(''), made = async pages => (await convertPdf(makePdf(pages), { figures: false })).document;
/** Lines of a paragraph, 14 points under each other. */
const lines = (words, x, y) => words.map((line, i) => [line, x, y - 14 * i]);

test('a line that had room for the next word ends its paragraph, a full one goes on', async () => {
    const { blocks } = await made([[...lines(['The river runs behind the old mill and turns', 'the wheel by night.', 'Nobody has seen the miller since the winter', 'and the wheel turns on.'], 60, 500)]]);
    assert.deepEqual(blocks.map(({ type }) => type), ['paragraph', 'paragraph']);
    assert.equal(text(blocks[0]), 'The river runs behind the old mill and turns the wheel by night.');
});

test('words side by side in several rows are a table, and stay in their columns', async () => {
    const { blocks } = await made([[['r0', 60, 500], ['result', 160, 500], ['r13', 60, 486], ['stack pointer', 160, 486], ['r14', 60, 472], ['return address', 160, 472]]]);
    assert.deepEqual(blocks.map(({ type }) => type), ['table']);
    assert.deepEqual(blocks[0].rows.map(row => row.map(cell => cell.map(run => run.text).join(''))), [['r0', 'result'], ['r13', 'stack pointer'], ['r14', 'return address']]);
});

test('every page keeps its own words and begins anew; a book without pages has the broken word whole', async () => {
    const { blocks } = await made([lines(['A sentence that reaches the end of its page and is bro-'], 60, 500), lines(['ken there goes on.'], 60, 500)]);
    assert.deepEqual(blocks.map(block => [block.page, block.start, text(block)]), [[1, true, 'A sentence that reaches the end of its page and is bro-'], [2, true, 'ken there goes on.']]);
    assert.deepEqual(joinPages(blocks).map(text), ['A sentence that reaches the end of its page and is broken there goes on.']);
});

test('large letters are a title, and the contents name it', async () => {
    const { blocks, contents } = await made([[['The Mill', 60, 540, 24], ...lines(['The river runs behind the old mill and turns', 'the wheel by night.'], 60, 480)]]);
    assert.deepEqual(blocks.map(({ type }) => type), ['heading', 'paragraph']);
    assert.ok(blocks[0].size > 1.5); assert.deepEqual(contents.map(({ title }) => title), ['The Mill']);
});

test('a page without a word is shown as it is printed', async () => {
    const { blocks } = await made([[]]);
    assert.deepEqual(blocks.map(({ type }) => type), ['figure']);
});
