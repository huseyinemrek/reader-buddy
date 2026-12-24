import test from 'node:test';
import assert from 'node:assert/strict';
import { placeWords } from '../server/services/speech.mjs';
import { guessLanguage, voiceName } from '../reader-core/spoken.js';

test('the language is known by its letters and its common words', () => {
    assert.equal(guessLanguage('Bu kitap çok güzel ve ben onu bir günde okudum ama sonra unuttum.'), 'tr');
    assert.equal(guessLanguage('The rain went on and the lamp stood by the window.', 'tr'), 'en');
    assert.equal(guessLanguage('これは本です。とてもおもしろいと思います。毎日読みます。'), 'ja');
    assert.equal(guessLanguage('12 34', 'de-DE'), 'de');
    assert.equal(voiceName('en-US-AvaMultilingualNeural'), 'Ava');
});
test('spoken words find their own place, also when one comes twice or is said otherwise', () => {
    const words = ['The', 'the', 'three', 'end'].map((word, i) => ({ word, at: i }));
    assert.deepEqual(placeWords('The cat, the 3 mice. End', words), [[0, 0], [9, 1], [21, 3]]);
});
