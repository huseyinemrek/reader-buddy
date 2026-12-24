import test from 'node:test';
import assert from 'node:assert/strict';
import { findWords, fold, snippet, unfold } from '../reader-core/fold.js';

test('a search finds words however they are written, at their own letters', () => {
    const text = '  “O\u00adkul’da”   ﬁnal—İSTANBUL ğüzel ｶ', folded = fold(text);
    for (const [asked, own] of [["okul'da", 'O\u00adkul’da'], ['final', 'ﬁnal'], ['l-istanbul', 'l—İSTANBUL'], ['" final', '”   ﬁnal'], ['GUZEL', 'ğüzel']]) {
        const words = fold(asked), at = folded.indexOf(words);
        assert.ok(at >= 0, asked);
        assert.equal(text.slice(...unfold(text, at, at + words.length)), own);
    }
    assert.notEqual(fold('が'), fold('か'));
    assert.deepEqual(findWords(['aba aba', 'x', 'ab'], 'ab'), [[0, 0], [0, 4], [2, 0]]);
    assert.deepEqual(findWords(['aba'], 'a'), []);
    assert.equal(snippet('bir iki üç', 4, 3).join('|'), 'bir |iki| üç');
});
