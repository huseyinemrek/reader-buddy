// AI accounts and background model calls API helpers.
import { api, stream } from './api.js';

export const streamAccountLogin = (id, options = {}) => stream(`/accounts/${id}/login`, { method: 'POST', ...options });
export const answerAccountLogin = (id, answer) => api(`/accounts/${id}/answer`, { method: 'POST', body: { answer } });
export const cancelAccountLogin = id => api(`/accounts/${id}/login`, { method: 'DELETE' });
export const useAccountNumber = (id, number) => api(`/accounts/${id}/use`, { method: 'PUT', body: { number } });
export const disconnectAccount = (id, number = '') => api(`/accounts/${id}?number=${number}`, { method: 'DELETE' });

export const fetchCalls = () => api('/calls');
export const streamCall = (id, options = {}) => stream(`/calls/${encodeURIComponent(id)}`, options);
export const askCall = (id, text) => api(`/calls/${encodeURIComponent(id)}/ask`, { method: 'POST', body: { text } });
