// Data, polling, snapshot, spoiler-override, and vault actions hook for the Library Map page.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../services/api.js';
import { toast } from '../../../../../reader-core/ui.js';

const POLL_MS = 5000;

export function useMapData() {
    const [data, setData] = useState({ state: null, graph: null, kinds: [], books: [], jobs: [], writer: null });
    const [accounts, setAccounts] = useState([]);
    const [versions, setVersions] = useState([]);
    const [vault, setVault] = useState(null);
    const [snapshot, setSnapshot] = useState(null);
    const [pulledLimits, setPulledLimits] = useState({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const abortRef = useRef(null);
    const pollRef = useRef(0);
    const snapshotRef = useRef(null);
    snapshotRef.current = snapshot;

    const refresh = useCallback(async ({ quiet = false } = {}) => {
        if (!quiet) setError('');
        const controller = abortRef.current;
        if (!controller || controller.signal.aborted) return;
        try {
            const [mapRes, accRes, verRes, vaultRes] = await Promise.all([
                api('/map', { signal: controller.signal }),
                api('/accounts', { signal: controller.signal }),
                api('/map/versions', { signal: controller.signal }),
                api('/vault', { signal: controller.signal }).catch(() => null)
            ]);
            if (controller.signal.aborted) return;
            setData(prev => (snapshotRef.current ? { ...mapRes, graph: prev.graph } : mapRes));
            setAccounts(accRes.accounts || []);
            setVersions(verRes.versions || []);
            setVault(vaultRes);
            setLoading(false);
            clearTimeout(pollRef.current);
            const active = mapRes.state?.status === 'running' || (mapRes.jobs || []).some(j => j.state === 'waiting' || j.state === 'working');
            if (active && !controller.signal.aborted) pollRef.current = setTimeout(() => { void refresh({ quiet: true }); }, POLL_MS);
        } catch (err) {
            if (controller.signal.aborted) return;
            setError(err.message);
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        abortRef.current = controller;
        void refresh();
        return () => {
            controller.abort();
            clearTimeout(pollRef.current);
        };
    }, [refresh]);

    const runAction = useCallback(async (path, options = {}, { onError } = {}) => {
        try {
            const res = await api(path, options);
            await refresh({ quiet: true });
            return res;
        } catch (err) {
            if (onError) onError(err);
            else toast(err.message);
            throw err;
        }
    }, [refresh]);

    const startMap = useCallback(body => runAction('/map', { method: 'POST', body }), [runAction]);
    const classify = useCallback((body, extra = {}) => runAction('/map/classify', { method: 'POST', body, ...extra }), [runAction]);
    const switchModel = useCallback(body => runAction('/map/model', { method: 'PUT', body }), [runAction]);
    const stopMap = useCallback(() => runAction('/map/run', { method: 'DELETE' }), [runAction]);
    const forgetMap = useCallback(async () => { setSnapshot(null); return runAction('/map', { method: 'DELETE' }); }, [runAction]);

    const openVersion = useCallback(async version => {
        if (version.isCurrent) { setSnapshot(null); return; }
        const res = await api(`/map/versions/${encodeURIComponent(version.id)}`);
        setSnapshot(res.version);
    }, []);

    const deleteVersion = useCallback(async id => {
        const res = await api(`/map/versions/${encodeURIComponent(id)}`, { method: 'DELETE' });
        setVersions(res.versions || []);
        if (snapshotRef.current?.id === id) setSnapshot(null);
        await refresh({ quiet: true });
    }, [refresh]);

    const setFinishedMany = useCallback(async (updates, prevLimits) => {
        try {
            await Promise.all(updates.map(({ bookId, finished }) =>
                api(`/map/books/${encodeURIComponent(bookId)}/finished`, { method: 'PUT', body: { finished } })
            ));
            await refresh({ quiet: true });
        } catch (err) {
            if (prevLimits) setPulledLimits(prevLimits);
            toast(err.message);
        }
    }, [refresh]);

    const setHybrid = useCallback(async enabled => {
        const res = await api('/vault/search-mode', { method: 'PUT', body: { enabled } });
        setVault(res);
        return res;
    }, []);

    const searchVault = useCallback(async (query, signal) => {
        const started = performance.now();
        const res = await api('/vault/search', { method: 'POST', body: { query, limit: 6 }, signal });
        return { ...res, ms: Math.round(performance.now() - started) };
    }, []);

    return {
        data, accounts, versions, vault, snapshot, setSnapshot, pulledLimits, setPulledLimits,
        loading, error, refresh, startMap, classify, switchModel, stopMap, forgetMap,
        openVersion, deleteVersion, setFinishedMany, setHybrid, searchVault
    };
}
