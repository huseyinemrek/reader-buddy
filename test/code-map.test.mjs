// The map of the code (CODE.md) says what the code says.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { codeMap, purposeOf, undescribed } from '../tools/code-map.mjs';

test('every file says what it is for, and the map is as new as the code', () => {
    assert.equal(purposeOf('// Reads a page\n// of v1.2 whole. Then rests.\nimport x'), 'Reads a page of v1.2 whole.');
    assert.equal(purposeOf('import x'), '');
    assert.deepEqual(undescribed(), [], 'begin each file with one sentence about it');
    assert.ok(fs.readFileSync(new URL('../CODE.md', import.meta.url), 'utf8') === codeMap(), 'run: node tools/code-map.mjs');
});
