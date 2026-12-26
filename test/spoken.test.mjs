import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createSpeech, placeWords } from '../server/services/speech.mjs';
import { guessLanguage, voiceName } from '../reader-core/spoken.js';
import { indexRuns, findRunSpan } from '../reader-core/page-words.js';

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

test('createSpeech retries dropped sockets, runs stretches in parallel, and tolerates malformed metadata', async () => {
    let created = 0, inflight = 0, peak = 0;
    const makeClient = () => {
        const id = ++created;
        return {
            async setMetadata() {
                inflight += 1; peak = Math.max(peak, inflight);
                await new Promise(resolve => setTimeout(resolve, 15));
                if (id === 1) { inflight -= 1; throw new Error('dropped worker'); }
            },
            toStream(text) {
                const audioStream = Readable.from([Buffer.from(`mp3:${text}`)]);
                const metadataStream = Readable.from(['{broken json', JSON.stringify({ Metadata: [{ Type: 'WordBoundary', Data: { Offset: 100000, text: { Text: 'Hello' } } }] })]);
                return { audioStream, metadataStream };
            },
            close() { inflight = Math.max(0, inflight - 1); }
        };
    };
    const speech = createSpeech({ makeClient, retryMs: 5 });
    const [first, second] = await Promise.all([
        speech.say('Hello first', 'en-US-AndrewMultilingualNeural'),
        speech.say('Hello second', 'en-US-AndrewMultilingualNeural')
    ]);
    assert.equal(Buffer.from(first.audio, 'base64').toString(), 'mp3:Hello first');
    assert.equal(Buffer.from(second.audio, 'base64').toString(), 'mp3:Hello second');
    assert.deepEqual(first.words, [[0, 10]]);
    assert.ok(peak >= 2, `expected parallel synthesis, got peak=${peak}`);
    assert.equal(created, 3);
});

test('createSpeech does not retry blank text or normal empty audio responses', async () => {
    let calls = 0;
    const makeClient = () => ({
        async setMetadata() { calls += 1; },
        toStream() { return { audioStream: Readable.from([]), metadataStream: null }; },
        close() {}
    });
    const speech = createSpeech({ makeClient, retryMs: 5 });
    await assert.rejects(() => speech.say('\u0007\u000b', 'en-US-AndrewMultilingualNeural'));
    assert.equal(calls, 0, 'control-only text fails before opening a socket');
    await assert.rejects(() => speech.say('???', 'en-US-AndrewMultilingualNeural'));
    assert.equal(calls, 1, 'normal turn.end with 0 bytes is not retried');
});

test('printed page word matcher locates hyphenated wraps and repeated words accurately', () => {
    const runs = [
        { node: 'n1', raw: 'The agent receives a reward and it is sug-' },
        { node: 'n2', raw: 'gested that the agent keeps the reward.' }
    ];
    const index = indexRuns(runs);
    const block = 'The agent receives a reward and it is suggested that the agent keeps the reward.';
    const hyphenated = findRunSpan(index, block, block.indexOf('suggested'), 'suggested'.length, 0);
    assert.ok(hyphenated);
    assert.equal(index.nodes[hyphenated.from], 'n1');
    assert.equal(index.nodes[hyphenated.to - 1], 'n2');
    const secondThe = findRunSpan(index, block, block.lastIndexOf('the '), 3, hyphenated.from);
    assert.ok(secondThe && secondThe.from > hyphenated.to);
    assert.equal(index.text.slice(secondThe.from, secondThe.to), 'the');
});
