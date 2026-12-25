// The voices that read aloud: Microsoft Edge's, through msedge-tts. A stretch of text comes back whole, with the moment of
// each word: { audio (base64 MP3), words: [[letter, milliseconds]] }.
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export const LONGEST = 2000;
const TRIES = 4, CONNECT_MS = 6000, SILENCE_MS = 12000;
const SIGNS = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const plain = text => text.replace(/&lt;|&gt;|&amp;/gu, sign => ({ '&lt;': '<', '&gt;': '>', '&amp;': '&' })[sign]);
const clean = text => text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/gu, ' ').replace(/[&<>]/gu, sign => SIGNS[sign]);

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

function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(signal.reason); return; }
        const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

async function once(text, voice, signal, makeClient) {
    const prepared = clean(text);
    if (!prepared.trim()) throw Object.assign(new Error('Seslendirilecek metin yok.'), { fatal: true });
    const client = makeClient(), stop = () => client.close();
    signal?.addEventListener('abort', stop, { once: true });
    try {
        await client.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, { wordBoundaryEnabled: true });
        // (What the service cannot say, control characters, would end the connection.)
        const { audioStream, metadataStream } = client.toStream(prepared), parts = [], words = [];
        metadataStream?.on('error', () => { /* The audio tells. */ }).on('data', part => {
            for (const piece of String(part).split(/(?<=\})\s*(?=\{)/u)) {
                try {
                    for (const { Type, Data } of JSON.parse(piece).Metadata || []) {
                        if (Type === 'WordBoundary') words.push({ word: plain(Data.text.Text), at: Math.round(Data.Offset / 10000) });
                    }
                } catch { /* Ignore partial or malformed metadata frames; audio still completes. */ }
            }
        });
        for await (const part of audioStream) parts.push(part);
        signal?.throwIfAborted();
        // Normal turn.end with 0 bytes means the voice had nothing to say for this input; retrying won't help (rany2/edge-tts #529).
        if (!parts.length) throw Object.assign(new Error('Ses servisi yanıt vermedi.'), { fatal: true });
        return { audio: Buffer.concat(parts).toString('base64'), words: placeWords(text, words) };
    } finally { signal?.removeEventListener('abort', stop); client.close(); }
}

export function createSpeech({ makeClient = () => new MsEdgeTTS({ connectionTimeoutMs: CONNECT_MS, synthesisTimeoutMs: SILENCE_MS }), retryMs = 500 } = {}) {
    let known = null;
    return {
        /** [{ name, locale }] */
        voices() {
            known ||= new MsEdgeTTS().getVoices().then(list => list.map(({ ShortName, Locale }) => ({ name: ShortName, locale: Locale }))).catch(error => { known = null; throw error; });
            return known;
        },
        /** Requests run in parallel so throttled multilingual voices stay ahead of playback; dropped sockets retry with exponential backoff. */
        async say(text, voice, signal) {
            for (let tries = 1; ; tries += 1) {
                signal?.throwIfAborted();
                try { return await once(text, voice, signal, makeClient); }
                catch (error) {
                    if (error?.fatal || signal?.aborted || tries === TRIES) throw error;
                    await sleep(retryMs * 2 ** (tries - 1), signal);
                }
            }
        }
    };
}
