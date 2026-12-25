// AI accounts, chats, characters, speech, and background model calls API helpers.
import { api, authHeaders, stream } from './api.js';

export const fetchAccounts = () => api('/accounts');
export const streamAccountLogin = (id, options = {}) => stream(`/accounts/${encodeURIComponent(id)}/login`, { method: 'POST', ...options });
export const answerAccountLogin = (id, answer) => api(`/accounts/${encodeURIComponent(id)}/answer`, { method: 'POST', body: { answer } });
export const cancelAccountLogin = id => api(`/accounts/${encodeURIComponent(id)}/login`, { method: 'DELETE' });
export const useAccountNumber = (id, number) => api(`/accounts/${encodeURIComponent(id)}/use`, { method: 'PUT', body: { number } });
export const disconnectAccount = (id, number = '') => api(`/accounts/${encodeURIComponent(id)}?number=${encodeURIComponent(number)}`, { method: 'DELETE' });

export const fetchChats = () => api('/chats');
export const fetchChat = id => api(`/chats/${encodeURIComponent(id)}`);
export const deleteChat = id => api(`/chats/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const streamChatTurn = (body, options = {}) => stream('/chats', { method: 'POST', body, ...options });
export const followChatTurn = (id, options = {}) => stream(`/chats/${encodeURIComponent(id)}/turn`, options);
export const stopChatTurn = id => api(`/chats/${encodeURIComponent(id)}/turn`, { method: 'DELETE' });
export const fetchFullness = (id, { provider, model }) => api(`/chats/${encodeURIComponent(id)}/fullness?${new URLSearchParams({ provider, model })}`);
export const shortenChat = id => api(`/chats/${encodeURIComponent(id)}/shorten`, { method: 'POST' });
export const undoChatTurn = turnId => api(`/undo/${encodeURIComponent(turnId)}`, { method: 'POST' });
export const fetchLibraryBooks = () => api('/library');

export const fetchCharacters = bookId => api(`/books/${encodeURIComponent(bookId)}/characters`);
export const updateCharacterVoice = (bookId, key, voice) =>
    api(`/books/${encodeURIComponent(bookId)}/characters/${encodeURIComponent(key)}`, { method: 'PUT', body: { voice } });
export const startCharacterPortrait = (bookId, key, options) =>
    api(`/books/${encodeURIComponent(bookId)}/characters/${encodeURIComponent(key)}/portrait`, { method: 'POST', body: options });
export const fetchWikiWork = () => api('/wiki-work');

export async function fetchCharacterFace(id, style, face, version, signal) {
    const headers = await authHeaders();
    const query = version ? `?v=${encodeURIComponent(version)}` : '';
    const response = await fetch(`/api/characters/${encodeURIComponent(id)}/${encodeURIComponent(style)}/${encodeURIComponent(face)}${query}`, { headers, signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.blob();
}

export const fetchSpeechVoices = () => api('/speech/voices');
export const fetchSpeechAudio = (text, voice, signal) => api('/speech', { method: 'POST', body: { text, voice }, signal });

export const fetchCalls = () => api('/calls');
export const streamCall = (id, options = {}) => stream(`/calls/${encodeURIComponent(id)}`, options);
export const askCall = (id, text) => api(`/calls/${encodeURIComponent(id)}/ask`, { method: 'POST', body: { text } });
