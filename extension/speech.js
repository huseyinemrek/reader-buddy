// Offscreen audio engine (speech.html): plays Reader server TTS (or direct Edge TTS fallback) outside host page CSP.
import { createEdgeSpeech, fetchDirectVoices } from './edge-speech.js';
import { t } from './words.js';

const MAX_PREFETCH = 4;
const direct = createEdgeSpeech();
let directVoices = null;

async function connected() {
    const answer = await chrome.runtime.sendMessage({ op: 'reader-server' });
    if (answer?.error) console.warn('Reader server unavailable:', answer.error);
    return answer?.url ? answer : null;
}

async function serverRequest(path, init = {}) {
    const server = await connected();
    if (!server) throw new Error(t('extensionUi.noServerConnected'));
    const headers = new Headers(init.headers);
    if (server.token) headers.set('Authorization', `Bearer ${server.token}`);
    const response = await fetch(`${server.url}${path}`, { ...init, headers });
    if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || t('tts.voices'));
    }
    return response.json();
}

async function voices() {
    if (await connected()) {
        try { return await serverRequest('/api/speech/voices'); }
        catch (error) { console.warn('Server voices failed, falling back to Edge direct:', error.message); }
    }
    directVoices ||= fetchDirectVoices().catch(error => { directVoices = null; throw error; });
    return directVoices;
}

async function synthesize(text, voice, signal) {
    if (await connected()) {
        try {
            const { audio, words } = await serverRequest('/api/speech', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text, voice }),
                signal
            });
            const bytes = Uint8Array.from(atob(audio), c => c.charCodeAt(0));
            return { blob: new Blob([bytes], { type: 'audio/mpeg' }), words };
        } catch (error) {
            if (signal?.aborted) throw error;
            console.warn('Server speech failed, falling back to Edge direct:', error.message);
        }
    }
    const chunks = [], words = [];
    for await (const event of direct(text, voice, 1, signal)) {
        if (event.audio) chunks.push(event.audio);
        else if (event.word) words.push([event.word.charIndex, event.word.offset]);
    }
    if (!chunks.length) throw new Error(t('tts.noAudio'));
    return { blob: new Blob(chunks, { type: 'audio/mpeg' }), words };
}

chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'reader-speech') return;
    const cache = new Map();
    let current = null;
    const send = message => { try { port.postMessage(message); } catch { /* Host tab went away. */ } };

    function prefetch(key, text, voice) {
        if (cache.has(key)) return cache.get(key);
        if (cache.size >= MAX_PREFETCH) {
            const oldest = cache.keys().next().value;
            cache.get(oldest).controller.abort();
            cache.delete(oldest);
        }
        const controller = new AbortController();
        const entry = { controller, promise: synthesize(text, voice, controller.signal) };
        entry.promise.catch(() => {});
        cache.set(key, entry);
        return entry;
    }

    function stopCurrent() {
        if (!current) return;
        clearInterval(current.timer);
        current.aborted = true;
        current.player?.pause();
        if (current.url) URL.revokeObjectURL(current.url);
        current = null;
    }

    function cancelAll() {
        stopCurrent();
        for (const entry of cache.values()) entry.controller.abort();
        cache.clear();
    }

    async function play({ id, key, text, voice, speed = 1 }) {
        stopCurrent();
        const state = { id, aborted: false, paused: false, timer: 0, player: null, url: '' };
        current = state;
        try {
            const entry = prefetch(key, text, voice);
            const { blob, words } = await entry.promise;
            cache.delete(key);
            if (state.aborted || current !== state) return;
            state.url = URL.createObjectURL(blob);
            const player = state.player = new Audio(state.url);
            player.preservesPitch = true;
            player.playbackRate = speed;
            let next = 0;
            state.timer = setInterval(() => {
                if (state.aborted || state.paused) return;
                let now = -1;
                while (next < words.length && words[next][1] <= player.currentTime * 1000 + 30) now = words[next++][0];
                if (now >= 0) send({ op: 'word', id, charIndex: now });
            }, 40);
            player.onended = () => {
                if (state.aborted || current !== state) return;
                while (next < words.length) send({ op: 'word', id, charIndex: words[next++][0] });
                stopCurrent();
                send({ op: 'end', id });
            };
            player.onerror = () => {
                if (state.aborted || current !== state) return;
                stopCurrent();
                send({ op: 'error', id, error: t('tts.playFailed') });
            };
            if (!state.paused) await player.play().catch(error => { if (error.name !== 'AbortError') throw error; });
        } catch (error) {
            if (state.aborted || current !== state) return;
            stopCurrent();
            send({ op: 'error', id, error: String(error?.message || error) });
        }
    }

    port.onMessage.addListener(message => {
        const { op, id } = message;
        if (op === 'voices') voices().then(list => send({ op, id, list }), error => send({ op, id, error: error.message }));
        else if (op === 'prepare') prefetch(message.key, message.text, message.voice);
        else if (op === 'say') void play(message);
        else if (op === 'speed' && current?.player) current.player.playbackRate = message.speed;
        else if (op === 'pause' && current) { current.paused = true; current.player?.pause(); }
        else if (op === 'resume' && current) { current.paused = false; current.player?.play().catch(() => {}); }
        else if (op === 'cancel') cancelAll();
    });
    port.onDisconnect.addListener(cancelAll);
});

// Local file: PDF reading on behalf of the asking tab only (requires "Allow access to file URLs").
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.op !== 'read-file') return;
    if (!sender.tab || !String(message.url).startsWith('file:') || message.url !== sender.url) {
        sendResponse({ error: t('extensionUi.fileTabOnly') });
        return;
    }
    const request = new XMLHttpRequest();
    request.open('GET', message.url);
    request.responseType = 'arraybuffer';
    request.onload = () => {
        const bytes = new Uint8Array(request.response || new ArrayBuffer(0));
        if (!bytes.length) { request.onerror(); return; }
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        sendResponse({ data: btoa(text) });
    };
    request.onerror = () => sendResponse({ error: t('extensionUi.filePermission') });
    request.send();
    return true;
});
