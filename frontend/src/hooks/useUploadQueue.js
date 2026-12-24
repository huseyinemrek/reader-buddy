// Sequential background book upload queue with progress, retry, cancel, and unload warning.
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.js';
import { classifyKind } from '../../../reader-core/kinds.js';
import { updateBook, uploadBookFile } from '../services/books.js';

function beforeUnload(event) {
    event.preventDefault();
    event.returnValue = '';
}

let nextId = 1;

export function useUploadQueue({ onAdded } = {}) {
    const [entries, setEntries] = useState([]);
    const entriesRef = useRef(entries);
    const busyRef = useRef(false);
    const warningRef = useRef(false);
    const onAddedRef = useRef(onAdded);
    onAddedRef.current = onAdded;

    const commit = useCallback(updater => {
        const next = typeof updater === 'function' ? updater(entriesRef.current) : updater;
        entriesRef.current = next;
        setEntries(next);
        const active = next.some(({ state }) => state === 'waiting' || state === 'sending');
        if (active !== warningRef.current) {
            warningRef.current = active;
            window[active ? 'addEventListener' : 'removeEventListener']('beforeunload', beforeUnload);
        }
    }, []);

    const makeEntry = file => ({
        id: nextId++,
        file,
        state: 'waiting',
        stage: 'queued',
        percent: null,
        error: '',
        stop: new AbortController()
    });

    const patchEntry = useCallback((id, patch) => {
        commit(list => list.map(item => (item.id === id ? { ...item, ...patch } : item)));
    }, [commit]);

    const drop = useCallback(id => {
        commit(list => list.filter(item => item.id !== id));
    }, [commit]);

    const pump = useCallback(async () => {
        if (busyRef.current) return;
        const entry = entriesRef.current.find(item => item.state === 'waiting');
        if (!entry) return;
        busyRef.current = true;
        patchEntry(entry.id, { state: 'sending', stage: 'preparing', percent: null, error: '' });
        try {
            let book = await uploadBookFile(entry.file, {
                signal: entry.stop.signal,
                onprogress: share => {
                    if (share < 1) {
                        patchEntry(entry.id, { stage: 'sending', percent: Math.min(99, Math.floor(share * 100)) });
                    } else {
                        patchEntry(entry.id, { stage: 'finalizing', percent: null });
                    }
                }
            });
            if (!book.kind) {
                const kind = classifyKind({ fileName: entry.file.name, title: book.title, format: book.format });
                book = await updateBook(book.id, { kind }).catch(() => book);
            }
            drop(entry.id);
            onAddedRef.current?.(book);
        } catch (error) {
            if (entry.stop.signal.aborted) drop(entry.id);
            else patchEntry(entry.id, { state: 'failed', stage: 'failed', error: error.message });
        } finally {
            busyRef.current = false;
            void pump();
        }
    }, [drop, patchEntry]);

    const add = useCallback(files => {
        const list = [...(files || [])];
        if (!list.length) return;
        commit(prev => [...prev, ...list.map(makeEntry)]);
        void pump();
    }, [commit, pump]);

    const cancel = useCallback(id => {
        const entry = entriesRef.current.find(item => item.id === id);
        if (!entry) return;
        entry.stop.abort(new Error(t('uploads.cancelled')));
        if (entry.state === 'waiting') drop(id);
    }, [drop]);

    const retry = useCallback(id => {
        const entry = entriesRef.current.find(item => item.id === id);
        if (!entry) return;
        commit(list => list.map(item => (item.id === id ? makeEntry(entry.file) : item)));
        void pump();
    }, [commit, pump]);

    useEffect(() => () => {
        for (const entry of entriesRef.current) entry.stop.abort(new Error(t('uploads.cancelled')));
        entriesRef.current = [];
        if (warningRef.current) {
            warningRef.current = false;
            removeEventListener('beforeunload', beforeUnload);
        }
    }, []);

    return { entries, add, cancel, retry, dismiss: drop };
}
