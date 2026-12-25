import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import en from '../frontend/src/i18n/words/en.js';
import tr from '../frontend/src/i18n/words/tr.js';

const ROOT = path.join(import.meta.dirname, '..');

test('every text that is asked for by name is in both dictionaries', () => {
    const files = ['frontend/src', 'reader-core', 'server', 'ai', 'worker'].flatMap(folder => fs.readdirSync(path.join(ROOT, folder), { recursive: true }).map(name => path.join(folder, name))).filter(name => /\.(?:m?js|jsx)$/u.test(name) && !name.includes('i18n'));
    const asked = files.flatMap(name => [...fs.readFileSync(path.join(ROOT, name), 'utf8').matchAll(/(?:\bt\(|\bsay\([^,']+, ?|\bRefusal\(\d+, ?|\bkey: ?|Key=")'?([a-z]\w*(?:\.\w+)+|(?<=t\(')\w+)['"]/gu)].map(([, key]) => ({ name, key })));
    const has = (words, key) => key.split('.').reduce((part, name) => part?.[name], words) !== undefined;
    assert.ok(asked.length > 500, `only ${asked.length} were found`);
    assert.deepEqual(asked.filter(({ key }) => !has(tr, key) || !has(en, key)), []);
});
