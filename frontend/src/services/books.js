// Library, shelf, note, OCR, and book upload requests.
import { t } from '../i18n/index.js';
import { api } from './api.js';

export const fetchLibrary = () => api('/library');
export const saveLibraryOrder = (sort, order) => api('/library', { method: 'PATCH', body: { sort, ...(order ? { order } : {}) } });

export const createShelf = name => api('/shelves', { method: 'POST', body: { name } });
export const deleteShelf = name => api(`/shelves/${encodeURIComponent(name)}`, { method: 'DELETE' });
export const saveSeries = (ids, series) => api('/series', { method: 'PATCH', body: { ids, series } });

export const updateBook = (id, body) => api(`/books/${id}`, { method: 'PATCH', body });
export const deleteBook = id => api(`/books/${id}`, { method: 'DELETE' });
export const resetBookPosition = id => api(`/books/${id}/position`, { method: 'DELETE' });
export const uploadBookCover = (id, file) => api(`/books/${id}/cover`, { method: 'PUT', file });
export const deleteBookCover = id => api(`/books/${id}/cover`, { method: 'DELETE' });

export const fetchOcrStatus = id => api(`/books/${id}/ocr`);
export const startOcr = (id, body) => api(`/books/${id}/ocr`, { method: 'POST', body });
export const chooseText = (id, own) => api(`/books/${id}/ocr`, { method: 'PATCH', body: { own } });
export const stopOcr = id => api(`/books/${id}/ocr`, { method: 'DELETE' });

export const fetchNotes = () => api('/notes');
export const updateNote = (bookId, noteId, text) => api(`/books/${bookId}/notes/${noteId}`, { method: 'PATCH', body: { text } });
export const deleteNote = (bookId, noteId) => api(`/books/${bookId}/notes/${noteId}`, { method: 'DELETE' });

/** Sends a book file via XHR so upload progress can be tracked (fetch cannot report upload progress). */
export function uploadBookFile(file, { onprogress, signal }) {
    return new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open('POST', `/api/books?name=${encodeURIComponent(file.name)}`);
        request.responseType = 'json';
        request.upload.onprogress = event => {
            if (event.lengthComputable && event.total > 0) onprogress(event.loaded / event.total);
        };
        request.upload.onload = () => onprogress(1);
        request.onload = () => request.status === 201 ? resolve(request.response) : reject(new Error(request.response?.error || t('uploads.addFailed')));
        request.onerror = () => reject(new Error(t('uploads.networkError')));
        request.onabort = () => reject(signal.reason);
        signal.addEventListener('abort', () => request.abort(), { once: true });
        request.send(file);
    });
}
