// Character list, selection, style/sound preferences, portrait drawing queue, and cached blob face URLs.
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.js';
import { kept } from '../services/api.js';
import { fetchCharacters, fetchWikiWork, startCharacterPortrait, updateCharacterVoice } from '../services/ai.js';
import { subjectKey } from '../../../reader-core/wiki/names.js';
import { canUseStyle, clearFaceCache, hasArt, loadFaceFrames, revokeFaceEntry } from './characterFaces.js';

const POLL_MS = 2500;

export function useCharacters({ onVoicesNeeded = () => {} } = {}) {
    const [bookId, setBookId] = useState(null);
    const [characters, setCharacters] = useState([]);
    const [hasWiki, setHasWiki] = useState(false);
    const [listed, setListed] = useState(false);
    const [selectedKey, setSelectedKey] = useState(null);
    const [fallbackName, setFallbackName] = useState('');
    const [style, setStyleState] = useState(() => (kept.get('characterStyle', 'svg') === 'image' ? 'image' : 'svg'));
    const [soundOn, setSoundOnState] = useState(() => kept.get('characterSound', true) !== false);
    const [drawingJob, setDrawingJob] = useState(null);
    const [stageNote, setStageNote] = useState('');
    const [faceTick, setFaceTick] = useState(0);

    const mountedRef = useRef(true);
    const epochRef = useRef(0);
    const pollTimerRef = useRef(0);
    const bookIdRef = useRef(null);
    const faceCacheRef = useRef(new Map());
    const facePendingRef = useRef(new Map());
    const onVoicesRef = useRef(onVoicesNeeded);
    onVoicesRef.current = onVoicesNeeded;

    const stopPolling = useCallback(() => {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = 0;
    }, []);

    const activeStyleFor = useCallback((item, account) => (
        style === 'image' && canUseStyle('image', item, account) ? 'image' : 'svg'
    ), [style]);

    const shownStyleFor = useCallback((item, account) => {
        const preferred = activeStyleFor(item, account);
        const other = preferred === 'svg' ? 'image' : 'svg';
        if (hasArt(item, preferred)) return preferred;
        return hasArt(item, other) ? other : null;
    }, [activeStyleFor]);

    const refresh = useCallback(async (targetBook, epoch = epochRef.current) => {
        if (!targetBook) return [];
        const result = await fetchCharacters(targetBook);
        if (epoch !== epochRef.current || !mountedRef.current) return null;
        const list = Array.isArray(result.characters) ? result.characters : [];
        setCharacters(list);
        setHasWiki(Boolean(result.wiki));
        setListed(true);
        return list;
    }, []);

    const pollPortrait = useCallback((targetBook, targetKey, targetId, targetStyle, epoch) => {
        stopPolling();
        pollTimerRef.current = setTimeout(async () => {
            if (epoch !== epochRef.current || !mountedRef.current) return;
            const jobs = await fetchWikiWork().catch(() => null);
            if (epoch !== epochRef.current || !mountedRef.current) return;
            const job = Array.isArray(jobs)
                ? jobs.findLast(entry => entry.kind === 'portrait' && entry.book === targetBook && entry.subject === targetKey)
                : null;
            if (job && (job.state === 'waiting' || job.state === 'working')) {
                setDrawingJob({ book: targetBook, key: targetKey, style: targetStyle, state: job.state, error: '' });
                setStageNote(t(job.state === 'waiting' ? 'chatPanel.drawQueued' : 'chatPanel.drawing'));
                pollPortrait(targetBook, targetKey, targetId, targetStyle, epoch);
                return;
            }
            if (job?.state === 'failed') {
                const message = job.error || t('chatPanel.drawFailed');
                setDrawingJob({ book: targetBook, key: targetKey, style: targetStyle, state: 'failed', error: message });
                setStageNote(message);
                return;
            }
            setDrawingJob(null);
            setStageNote('');
            if (targetId) revokeFaceEntry(faceCacheRef.current, `${targetId}:${targetStyle}`);
            await refresh(targetBook, epoch);
            if (mountedRef.current) setFaceTick(tick => tick + 1);
        }, POLL_MS);
    }, [refresh, stopPolling]);

    const load = useCallback(async nextBookId => {
        const epoch = ++epochRef.current;
        stopPolling();
        if (nextBookId !== bookIdRef.current) {
            bookIdRef.current = nextBookId || null;
            setBookId(nextBookId || null);
            setCharacters([]);
            setHasWiki(false);
            setListed(false);
            setDrawingJob(null);
            setStageNote('');
        }
        if (!nextBookId) return [];
        try {
            const list = await refresh(nextBookId, epoch);
            if (!list || epoch !== epochRef.current || !mountedRef.current) return [];
            if (list.length) {
                const jobs = await fetchWikiWork().catch(() => null);
                const active = Array.isArray(jobs)
                    ? jobs.findLast(entry => entry.kind === 'portrait' && entry.book === nextBookId && (entry.state === 'waiting' || entry.state === 'working'))
                    : null;
                if (active && epoch === epochRef.current && mountedRef.current) {
                    const target = list.find(item => item.key === active.subject);
                    setDrawingJob({ book: nextBookId, key: active.subject, style: active.style, state: active.state, error: '' });
                    setStageNote(t(active.state === 'waiting' ? 'chatPanel.drawQueued' : 'chatPanel.drawing'));
                    pollPortrait(nextBookId, active.subject, target?.id || null, active.style, epoch);
                }
            }
            return list;
        } catch {
            if (epoch === epochRef.current && mountedRef.current) setListed(true);
            return [];
        }
    }, [refresh, stopPolling, pollPortrait]);

    const drawPortrait = useCallback(async (item, { bookId: targetBook = bookIdRef.current, account, style: styleOverride } = {}) => {
        if (!item || !targetBook || !account?.provider || !account?.model) return;
        const targetStyle = styleOverride && canUseStyle(styleOverride, item, account) ? styleOverride : activeStyleFor(item, account);
        const epoch = epochRef.current;
        setDrawingJob({ book: targetBook, key: item.key, style: targetStyle, state: 'waiting', error: '' });
        setStageNote(t('characterChat.drawStarting'));
        try {
            await startCharacterPortrait(targetBook, item.key, {
                provider: account.provider, model: account.model, level: account.level || undefined, style: targetStyle
            });
            if (epoch !== epochRef.current || !mountedRef.current) return;
            pollPortrait(targetBook, item.key, item.id, targetStyle, epoch);
        } catch (error) {
            if (epoch !== epochRef.current || !mountedRef.current) return;
            setDrawingJob({ book: targetBook, key: item.key, style: targetStyle, state: 'failed', error: error.message });
            setStageNote(error.message);
        }
    }, [activeStyleFor, pollPortrait]);

    const ensureFaces = useCallback((item, targetStyle) => loadFaceFrames({
        item,
        targetStyle,
        cache: faceCacheRef.current,
        pending: facePendingRef.current,
        isMounted: () => mountedRef.current,
        onLoaded: () => setFaceTick(tick => tick + 1)
    }), []);

    const selectByKey = useCallback((key, name = '') => {
        setSelectedKey(key || null);
        setFallbackName(name || '');
        setStageNote('');
        if (key) void onVoicesRef.current();
    }, []);

    const meet = useCallback(async (targetBook, ref) => {
        const list = await load(targetBook);
        const raw = typeof ref === 'string' ? ref : ref?.key || ref?.name || ref?.title || '';
        const target = subjectKey(raw);
        if (!target) return null;
        const found = list.find(item => item.key === target || subjectKey(item.name) === target);
        if (!found) return null;
        selectByKey(found.key, found.name);
        return found;
    }, [load, selectByKey]);

    const saveVoice = useCallback(async (item, nextVoice, targetBook = bookIdRef.current) => {
        if (!item || !targetBook) return false;
        try {
            await updateCharacterVoice(targetBook, item.key, nextVoice);
            if (mountedRef.current) {
                setCharacters(prev => prev.map(entry => (entry.key === item.key ? { ...entry, voice: nextVoice } : entry)));
            }
            return true;
        } catch (error) {
            if (mountedRef.current) setStageNote(error.message);
            return false;
        }
    }, []);

    const setStyle = useCallback(next => {
        const value = next === 'image' ? 'image' : 'svg';
        kept.set('characterStyle', value);
        setStyleState(value);
    }, []);

    const setSoundOn = useCallback(next => {
        const value = Boolean(next);
        kept.set('characterSound', value);
        setSoundOnState(value);
    }, []);

    const clearSelection = useCallback(() => {
        setSelectedKey(null);
        setFallbackName('');
        setStageNote('');
    }, []);

    const close = useCallback(() => {
        epochRef.current += 1;
        stopPolling();
    }, [stopPolling]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            epochRef.current += 1;
            stopPolling();
            clearFaceCache(faceCacheRef.current, facePendingRef.current);
        };
    }, [stopPolling]);

    const selected = selectedKey
        ? (characters.find(item => item.key === selectedKey) || { key: selectedKey, name: fallbackName || selectedKey, gender: null, id: null, voice: null, art: {} })
        : null;
    const isDrawingFor = useCallback((item, targetBook) => Boolean(
        item && targetBook && drawingJob && drawingJob.book === targetBook
        && drawingJob.key === item.key && (drawingJob.state === 'waiting' || drawingJob.state === 'working')
    ), [drawingJob]);

    return {
        bookId, characters, hasWiki, listed, selected, selectedKey, style, setStyle, soundOn, setSoundOn,
        drawingJob, isDrawingFor, stageNote, setStageNote, faceTick, faceCacheRef,
        load, refresh, selectByKey, clearSelection, meet, drawPortrait, saveVoice, ensureFaces,
        activeStyleFor, shownStyleFor, close
    };
}
