// The voices that read aloud: Microsoft Edge's, through msedge-tts. A stretch of text comes back whole, with the moment of
// each word: { audio (base64 MP3), words: [[letter, milliseconds]] }.
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export const LONGEST = 2000;
const TRIES = 3, SILENCE = 20000, SIGNS = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const plain = text => text.replace(/&lt;|&gt;|&amp;/gu, sign => ({ '&lt;': '<', '&gt;': '>', '&amp;': '&' })[sign]);

/** Where the spoken words, in their order, stand in `text`. */
export function placeWords(text, words) {
    const lower = text.toLowerCase();
    let from = 0;
    return words.flatMap(({ word, at }) => {
        const found = lower.indexOf(word.toLowerCase(), from);
        if (!word || found < 0) return [];
        from = found + word.length;
        return [[found, at]];
    });
}
async function once(text, voice, signal) {
    const client = new MsEdgeTTS({ connectionTimeoutMs: 15000, synthesisTimeoutMs: SILENCE }), stop = () => client.close();
    signal?.addEventListener('abort', stop, { once: true });
    try {
        await client.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, { wordBoundaryEnabled: true });
        // (What the service cannot say, control characters, would end the connection.)
        const { audioStream, metadataStream } = client.toStream(text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/gu, ' ').replace(/[&<>]/gu, sign => SIGNS[sign])), parts = [], words = [];
        metadataStream?.on('error', () => { /* The audio tells. */ }).on('data', part => {
            for (const piece of String(part).split(/(?<=\})\s*(?=\{)/u)) for (const { Type, Data } of JSON.parse(piece).Metadata || []) if (Type === 'WordBoundary') words.push({ word: plain(Data.text.Text), at: Math.round(Data.Offset / 10000) });
        });
        for await (const part of audioStream) parts.push(part);
        signal?.throwIfAborted();
        if (!parts.length) throw new Error('Ses servisi yanıt vermedi.');
        return { audio: Buffer.concat(parts).toString('base64'), words: placeWords(text, words) };
    } finally { signal?.removeEventListener('abort', stop); client.close(); }
}
export function createSpeech() {
    let known = null;
    return {
        /** [{ name, locale }] */
        voices() {
            known ||= new MsEdgeTTS().getVoices().then(list => list.map(({ ShortName, Locale }) => ({ name: ShortName, locale: Locale }))).catch(error => { known = null; throw error; });
            return known;
        },
        /** The service drops a request now and then: it is asked again. */
        async say(text, voice, signal) {
            for (let tries = 1; ; tries += 1) {
                try { return await once(text, voice, signal); }
                catch (error) { if (signal?.aborted || tries === TRIES) throw error; await new Promise(resolve => setTimeout(resolve, 500 * tries)); }
            }
        }
    };
}
