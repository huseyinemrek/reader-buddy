// The sound of a stretch of text with the moment of each word: { audio (base64 MP3), words: [[letter, milliseconds]] }.
// Microsoft is asked from the reader's own computer where that can be, so that many may listen at once and not all of
// it comes from the server's one address: Edge may ask by itself, Chrome through the extension. Else the server asks.
import { edgeSound } from './edge-speech.js';
import { api } from './ui.js';

const EXTENSION = 'eihojopagnlgfggmnkkebbafdhmdehik';
const throughExtension = async (text, voice) => {
    const sound = await chrome.runtime.sendMessage(EXTENSION, { op: 'sound', text, voice });
    if (!sound?.audio) throw new Error(sound?.error);
    return sound;
};
// A page sees chrome.runtime only when an extension listens to its address.
const ownWay = () => /\bEdg(A|iOS)?\//u.test(navigator.userAgent) ? edgeSound : globalThis.chrome?.runtime?.sendMessage ? throughExtension : null;
let failed = false;

export async function soundOf(text, voice, signal) {
    const own = !failed && ownWay();
    if (own) {
        try { return await own(text, voice, signal); }
        catch (error) {
            signal?.throwIfAborted();
            failed = true;   // until the page is opened again, so that not every sentence waits for it
            console.warn('The server asks for the voice:', error.message);
        }
    }
    return api('/speech', { method: 'POST', body: { text, voice }, signal });
}
