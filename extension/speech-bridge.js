// Port bridge from host page (player.js) to the extension's offscreen audio page (speech.js).
import { t } from './words.js';

export function createSpeechBridge() {
    let channel = null, open = null, nextId = 1, active = null;
    const pending = new Map();

    function lost(port, error) {
        if (port && port !== open) return;
        channel = open = null;
        for (const h of pending.values()) h.reject(error);
        pending.clear();
        if (active) { const reject = active.reject; active = null; reject(error); }
    }

    function connect() {
        channel ||= chrome.runtime.sendMessage({ op: 'ensure-speech' }).then(answer => {
            if (answer?.error) throw new Error(answer.error);
            const port = chrome.runtime.connect({ name: 'reader-speech' });
            open = port;
            port.onMessage.addListener(msg => {
                if (msg.op === 'voices') {
                    const h = pending.get(msg.id);
                    pending.delete(msg.id);
                    if (msg.error) h?.reject(new Error(msg.error));
                    else h?.resolve(msg.list);
                } else if (active?.id === msg.id) {
                    if (msg.op === 'word') active.onword?.(msg.charIndex);
                    else if (msg.op === 'end') { const resolve = active.resolve; active = null; resolve(); }
                    else if (msg.op === 'error') { const reject = active.reject; active = null; reject(new Error(msg.error)); }
                }
            });
            port.onDisconnect.addListener(() => lost(port, new Error(t('extensionUi.bridgeLost'))));
            return port;
        });
        return channel;
    }

    const send = msg => connect().then(port => port.postMessage(msg)).catch(err => lost(null, err));
    return {
        voices: () => new Promise((resolve, reject) => {
            const id = nextId++;
            pending.set(id, { resolve, reject });
            send({ op: 'voices', id });
        }),
        create: (voice, signal) => {
            signal.addEventListener('abort', () => {
                if (active) { const resolve = active.resolve; active = null; resolve(); }
                if (channel) send({ op: 'cancel' });
            }, { once: true });
            return {
                prepare(text) {
                    const key = `${voice}\n${text}`;
                    if (channel) send({ op: 'prepare', key, text, voice });
                    return { key, text };
                },
                say({ key, text }, { onword, speed }) {
                    return new Promise((resolve, reject) => {
                        if (signal.aborted) return resolve();
                        const id = nextId++;
                        active = { id, onword, resolve, reject };
                        send({ op: 'say', id, key, text, voice, speed });
                    });
                },
                pause() { if (channel) send({ op: 'pause' }); },
                resume() { if (channel) send({ op: 'resume' }); },
                setSpeed(speed) { if (channel) send({ op: 'speed', speed }); return true; }
            };
        }
    };
}
