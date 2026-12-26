// Toolbar button, Alt+P shortcut, selection context menu, offscreen audio document, and server token gate.
import { serverToken } from './account.js';
import { t } from './words.js';

chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({ id: 'read-selection', title: t('extensionUi.contextMenu'), contexts: ['selection'] });
    ensureSpeechDocument().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
    ensureSpeechDocument().catch(() => {});
});

async function ensureSpeechDocument() {
    if (!chrome.offscreen) return;
    try {
        if (typeof chrome.offscreen.hasDocument === 'function' && await chrome.offscreen.hasDocument()) return;
        await chrome.offscreen.createDocument({
            url: 'speech.html',
            reasons: ['AUDIO_PLAYBACK', 'BLOBS'],   // for playback alone it is closed after 30 silent seconds, also amid a request
            justification: 'Reader TTS API requests and audio playback'
        });
    } catch (error) {
        if (!/single offscreen document/iu.test(error.message)) throw error;
    }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.op === 'ensure-speech') {
        ensureSpeechDocument().then(() => sendResponse({ ok: true }), error => sendResponse({ error: error.message }));
        return true;
    }
    // Lend the server URL and token only to the extension's offscreen speech page, never to host pages.
    if (message?.op === 'reader-server' && sender.url === chrome.runtime.getURL('speech.html')) {
        serverToken().then(sendResponse, error => sendResponse({ error: error.message }));
        return true;
    }
});

// The reader's own site, the only one the manifest lets in, has its voices asked for from this computer: by the speech
// page, as Chrome does not apply rules.json to what a service worker asks.
chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    if (message?.op !== 'sound') return;
    ensureSpeechDocument().then(() => chrome.runtime.sendMessage({ op: 'sound', text: String(message.text), voice: String(message.voice) }))
        .then(sendResponse, error => sendResponse({ error: error.message }));
    return true;
});

async function run(tab, command) {
    const target = { tabId: tab.id };
    try {
        await ensureSpeechDocument().catch(() => {});
        const [{ result: loaded }] = await chrome.scripting.executeScript({ target, func: () => typeof globalThis.readerSpeech === 'function' });
        if (!loaded) {
            await chrome.scripting.insertCSS({ target, files: ['highlight.css'] });
            await chrome.scripting.executeScript({ target, files: ['content.js'] });
        }
        const [{ result: failure }] = await chrome.scripting.executeScript({
            target,
            args: [command],
            func: cmd => Promise.resolve(globalThis.readerSpeech(cmd)).then(() => '', error => String(error?.message || error))
        });
        if (failure) throw new Error(failure);
        chrome.action.setBadgeText({ tabId: tab.id, text: '' });
        chrome.action.setTitle({ tabId: tab.id, title: t('extensionUi.actionTitle') });
    } catch (error) {
        chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
        chrome.action.setTitle({ tabId: tab.id, title: t('extensionUi.cannotRead', { error: error.message }) });
        console.warn('Ink Reader read-aloud:', error);
    }
}

chrome.action.onClicked.addListener(tab => run(tab, 'toggle'));
chrome.commands.onCommand.addListener((_command, tab) => run(tab, 'toggle'));
chrome.contextMenus.onClicked.addListener((info, tab) => run(tab, { command: 'start', text: info.selectionText }));
