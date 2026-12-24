// Administrator endpoint helpers.
import { api } from './api.js';

export const fetchAdminMe = () => api('/admin/me');
export const fetchAdminSummary = () => api('/admin/summary');
export const fetchAccountBooks = uid => api(`/admin/accounts/${encodeURIComponent(uid)}/books`);
export const setAccountAccess = (uid, blocked) => api(`/admin/accounts/${encodeURIComponent(uid)}/access`, { method: 'POST', body: { blocked } });
export const deleteAdminAccount = uid => api(`/admin/accounts/${encodeURIComponent(uid)}`, { method: 'DELETE' });
export const deleteAdminBook = (uid, bookId) => api(`/admin/accounts/${encodeURIComponent(uid)}/books/${encodeURIComponent(bookId)}`, { method: 'DELETE' });

export function fetchFirebaseUsers(search = '', pageToken = '') {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    else if (pageToken) params.set('pageToken', pageToken);
    return api(`/admin/firebase/users?${params.toString()}`);
}

export const setFirebaseUserDisabled = (uid, disabled) => api(`/admin/firebase/users/${encodeURIComponent(uid)}/disabled`, { method: 'POST', body: { disabled } });
export const revokeFirebaseUser = uid => api(`/admin/firebase/users/${encodeURIComponent(uid)}/revoke`, { method: 'POST' });
