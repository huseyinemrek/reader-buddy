// Offscreen audio engine (speech.html): plays the voices outside the host page's CSP.
import { edgeSound, fetchDirectVoices } from './core/edge-speech.js';
import { t } from './words.js';

const MAX_PREFETCH = 8;
let voiceList = null;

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

/** From this computer; if Microsoft does not answer it, from the Reader server the reader connected. */
async function eitherWay(own, path, init) {
    try { return await own(); }
    catch (error) {
        if (init?.signal?.aborted || !await connected()) throw error;
        console.warn('The server asks for the voice:', error.message);
        return serverRequest(path, init);
    }
}

function voices() {
    voiceList ||= eitherWay(fetchDirectVoices, '/api/speech/voices').catch(error => { voiceList = null; throw error; });
    return voiceList;
}

const synthesize = (text, voice, signal) => eitherWay(() => edgeSound(text, voice, signal), '/api/speech', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice }), signal
});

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
        entry.promise.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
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
            const { audio, words } = await entry.promise;
            cache.delete(key);
            if (state.aborted || current !== state) return;
            state.url = URL.createObjectURL(new Blob([Uint8Array.from(atob(audio), c => c.charCodeAt(0))], { type: 'audio/mpeg' }));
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
        else if (op === 'prepare') {
            const entry = prefetch(message.key, message.text, message.voice);
            if (id != null) entry.promise.then(() => send({ op: 'prepared', id }), error => send({ op: 'prepared', id, error: String(error?.message || error) }));
        }
        else if (op === 'say') void play(message);
        else if (op === 'speed' && current?.player) current.player.playbackRate = message.speed;
        else if (op === 'pause' && current) { current.paused = true; current.player?.pause(); }
        else if (op === 'resume' && current) { current.paused = false; current.player?.play().catch(() => {}); }
        else if (op === 'cancel') cancelAll();
    });
    port.onDisconnect.addListener(cancelAll);
});

// A stretch of text the reader's site wants to hear (background.js).
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.op !== 'sound' || sender.tab) return;
    edgeSound(message.text, message.voice).then(sendResponse, error => sendResponse({ error: error.message }));
    return true;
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
