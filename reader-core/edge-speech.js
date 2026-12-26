// Asks Microsoft Edge's voices directly, from an Edge page or from the extension: other browsers are refused.
import { SEC_MS_GEC_VERSION, TRUSTED_CLIENT_TOKEN, generateSecMsGec } from './sec-ms-gec.js';
import { t } from '../frontend/src/i18n/index.js';

export { generateSecMsGec };

const PART_BYTES = 4096;
const IDLE_MS = 12000;
const ATTEMPTS = 3;
const encoder = new TextEncoder();
const hex = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
const escapeXml = text => text.replace(/[&<>]/gu, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const unescapeXml = text => text.replace(/&lt;|&gt;|&amp;/gu, e => ({ '&lt;': '<', '&gt;': '>', '&amp;': '&' })[e]);

export const directConnectionUrl = () =>
    `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${generateSecMsGec()}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;

export async function fetchDirectVoices() {
    const res = await fetch(`https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${generateSecMsGec()}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`);
    if (!res.ok) throw new Error(t('tts.microsoftVoices', { status: res.status }));
    const list = await res.json();
    return list.map(v => ({ name: v.ShortName, locale: v.Locale }));
}

export function serviceVoice(voice) {
    const match = /^([a-z]{2,})-([A-Z]{2,})-(.+Neural)$/u.exec(voice);
    if (!match) return voice;
    let [, language, region, name] = match;
    const dash = name.indexOf('-');
    if (dash >= 0) { region += `-${name.slice(0, dash)}`; name = name.slice(dash + 1); }
    return `Microsoft Server Speech Text to Speech Voice (${language}-${region}, ${name})`;
}

export function serviceRate(rate) {
    const percent = Math.round((Math.min(2, Math.max(0.5, Number(rate) || 1)) - 1) * 100);
    return `${percent >= 0 ? '+' : ''}${percent}%`;
}

const lastByte = (bytes, value, before) => bytes.subarray(0, before).lastIndexOf(value);
const asciiTrim = text => text.replace(/^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/gu, '');

export function speechParts(text) {
    let bytes = encoder.encode(escapeXml(text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, ' ')));
    const decoder = new TextDecoder(), parts = [];
    while (bytes.length > PART_BYTES) {
        let at = lastByte(bytes, 0x0a, PART_BYTES);
        if (at < 0) at = lastByte(bytes, 0x20, PART_BYTES);
        if (at < 0) at = bytes.length;
        while (at > 0 && lastByte(bytes, 0x26, at) >= 0) {
            const amp = lastByte(bytes, 0x26, at);
            if (bytes.subarray(amp, at).includes(0x3b)) break;
            at = amp;
        }
        const part = asciiTrim(decoder.decode(bytes.subarray(0, at)));
        if (part) parts.push(part);
        bytes = bytes.subarray(at > 0 ? at : 1);
    }
    const rest = asciiTrim(decoder.decode(bytes));
    if (rest) parts.push(rest);
    return parts;
}

export function wordMapper(text) {
    const lower = text.toLocaleLowerCase();
    let from = 0;
    return word => {
        const spoken = String(word || '').trim();
        if (!spoken) return null;
        let at = text.indexOf(spoken, from);
        if (at < 0) at = lower.indexOf(spoken.toLocaleLowerCase(), from);
        if (at < 0) return null;
        from = at + spoken.length;
        return at;
    };
}

export function createEdgeSpeech({ connection = () => ({ url: directConnectionUrl() }), WebSocketClass = globalThis.WebSocket, retryMs = 600 } = {}) {
    async function* attempt(text, voice, rate, signal) {
        const parts = speechParts(text), map = wordMapper(text), queue = [];
        if (!parts.length) throw Object.assign(new Error(t('tts.noAudio')), { fatal: true });
        const { url } = await connection();
        signal?.throwIfAborted();
        const socket = new WebSocketClass(`${url}&ConnectionId=${hex()}`);
        socket.binaryType = 'arraybuffer';
        let wake = null, failure = null, finished = false, timer = null, part = 0, partBytes = 0, audioBytes = 0, compensation = 0;
        const notify = () => { wake?.(); wake = null; };
        const close = () => { clearTimeout(timer); try { socket.close(); } catch { /* Already closed. */ } };
        const fail = error => { failure ||= error; close(); notify(); };
        const idle = () => { clearTimeout(timer); timer = setTimeout(() => fail(Object.assign(new Error(t('server.ttsSilent')), { fatal: true })), IDLE_MS); };
        const aborted = () => fail(signal.reason || new DOMException(t('tts.stopped'), 'AbortError'));
        signal?.addEventListener('abort', aborted, { once: true });
        const sendPart = () => socket.send(`X-RequestId:${hex()}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${new Date().toString()}Z\r\nPath:ssml\r\n\r\n` +
            `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${serviceVoice(voice)}'>` +
            `<prosody pitch='+0Hz' rate='${serviceRate(rate)}' volume='+0%'>${parts[part]}</prosody></voice></speak>`);
        idle();
        socket.onopen = () => {
            idle();
            socket.send(`X-Timestamp:${new Date().toString()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
                '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"true"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n');
            sendPart();
        };
        socket.onmessage = ({ data }) => {
            idle();
            if (typeof data === 'string') {
                const split = data.indexOf('\r\n\r\n'), head = data.slice(0, split);
                if (/^Path:audio\.metadata\r?$/mu.test(head)) {
                    let meta = null;
                    try { meta = JSON.parse(data.slice(split + 4)); } catch { /* Malformed metadata frame; audio still plays. */ }
                    for (const item of meta?.Metadata || []) {
                        if (item.Type !== 'WordBoundary') continue;
                        const at = map(unescapeXml(item.Data?.text?.Text || ''));
                        if (at !== null) queue.push({ word: { charIndex: at, offset: Math.round((item.Data.Offset + compensation) / 10000) } });
                    }
                    notify();
                } else if (/^Path:turn\.end\r?$/mu.test(head)) {
                    audioBytes += partBytes;
                    partBytes = 0;
                    compensation = Math.floor(audioBytes * 8 * 10_000_000 / 48_000);
                    if (++part < parts.length) sendPart();
                    else if (!audioBytes) fail(Object.assign(new Error(t('server.ttsAudio', { error: 'NoAudioReceived' })), { fatal: true }));
                    else { finished = true; close(); notify(); }
                }
            } else {
                const bytes = new Uint8Array(data), audio = bytes.subarray(((bytes[0] << 8) | bytes[1]) + 2);
                if (!audio.length) return;
                partBytes += audio.length;
                queue.push({ audio: audio.slice() });
                notify();
            }
        };
        socket.onerror = () => fail(new Error(t('tts.noDirect')));
        socket.onclose = () => { if (!finished) fail(new Error(t('tts.closed'))); };
        try {
            for (;;) {
                if (failure) throw failure;
                if (queue.length) { yield queue.shift(); continue; }
                if (finished) return;
                await new Promise(resolve => { wake = resolve; });
            }
        } finally {
            signal?.removeEventListener('abort', aborted);
            close();
        }
    }
    return async function* stream(text, voice, rate, signal) {
        for (let tries = 1; ; tries++) {
            let audio = false;
            try {
                for await (const event of attempt(text, voice, rate, signal)) { audio ||= Boolean(event.audio); yield event; }
                return;
            } catch (error) {
                if (error?.fatal || audio || signal?.aborted || tries >= ATTEMPTS) throw error;
                await new Promise((resolve, reject) => {
                    if (signal?.aborted) { reject(signal.reason); return; }
                    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
                    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, retryMs * 2 ** (tries - 1));
                    signal?.addEventListener('abort', onAbort, { once: true });
                });
            }
        }
    };
}

const direct = createEdgeSpeech();
/** The whole sound of `text` as the server gives it: { audio (base64 MP3), words: [[letter, milliseconds]] }. */
export async function edgeSound(text, voice, signal) {
    const words = [];
    let audio = '';
    for await (const event of direct(text, voice, 1, signal)) {
        if (event.word) words.push([event.word.charIndex, event.word.offset]);
        else for (let i = 0; i < event.audio.length; i += 0x8000) audio += String.fromCharCode(...event.audio.subarray(i, i + 0x8000));
    }
    return { audio: btoa(audio), words };
}
