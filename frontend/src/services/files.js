// REST client of the reader's own files (/files).
import { api, authHeaders } from './api.js';

export const fetchFolder = (path, options) => api(`/files?path=${encodeURIComponent(path)}`, options);
export const fileAddress = (path, save = false) => `/api/files/content?path=${encodeURIComponent(path)}${save ? '&save=1' : ''}`;
export async function fetchFileText(path, options = {}) {
    const response = await fetch(fileAddress(path), { headers: await authHeaders(), ...options });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || String(response.status));
    return response.text();
}
