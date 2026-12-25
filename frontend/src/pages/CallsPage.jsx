// Background model calls screen (/calls): live NDJSON stream, token/duration stats, and follow-up prompts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fold } from '../../../reader-core/fold.js';
import { locale, t } from '../i18n/index.js';
import { useLocale } from '../hooks/useLocale.js';
import { askCall, fetchCalls, streamCall } from '../services/ai.js';
import { CallTurnItem } from '../components/chat/CallsView.jsx';
import { formatClock, formatNum, isCallRunning, markCallHeard, nameOfCall } from '../components/chat/callsFormat.js';
import { Icon } from '../components/layout/Icon.jsx';
import { TopBar } from '../components/layout/TopBar.jsx';

const LIST_EVERY = 4000;
const named = call => nameOfCall(call, kind => t(`calls.kinds.${kind}`));
/** The picture a call made, as it stands now. */
const pictureOf = ({ kind, bookId, subject, character, style, at }) => (kind === 'picture' ? `/api/books/${bookId}/wiki/pictures/${encodeURIComponent(subject)}?v=${at}` : kind === 'portrait' && character ? `/api/characters/${character}/${style}/idle?v=${at}` : null);
const clock = at => formatClock(at, locale());
const formatDuration = ms => {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? t('calls.seconds', { s }) : t('calls.minutes', { m: Math.floor(s / 60), s: s % 60 });
};
function dayOf(at) {
    const midnight = v => new Date(v).setHours(0, 0, 0, 0);
    const days = Math.round((midnight(Date.now()) - midnight(at)) / 86_400_000);
    if (days < 2) return t(days < 1 ? 'calls.today' : 'calls.yesterday');
    return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long' }).format(at);
}
const took = call => formatDuration(call.status === 'running' ? Date.now() - call.began : call.ms);

export function CallsPage() {
    const { language } = useLocale();
    const [calls, setCalls] = useState([]);
    const [loaded, setLoaded] = useState(false);
    const [problem, setProblem] = useState('');
    const [filter, setFilter] = useState('');
    const [watched, setWatched] = useState(null);
    const [turns, setTurns] = useState([]);
    const [panelOpen, setPanelOpen] = useState(false);
    const [lost, setLost] = useState(false);
    const [asking, setAsking] = useState(false);
    const [askProblem, setAskProblem] = useState('');
    const [question, setQuestion] = useState('');
    const [atEnd, setAtEnd] = useState(true);
    const [, setTick] = useState(0);

    const aliveRef = useRef(true);
    const timerRef = useRef(0);
    const watchingRef = useRef(null);
    const watchedRef = useRef(null);
    const callsRef = useRef([]);
    const atEndRef = useRef(true);
    const goesOnRef = useRef(false);
    const questionRef = useRef('');
    const logRef = useRef(null);
    const questionElRef = useRef(null);
    const rowRefs = useRef(new Map());

    watchedRef.current = watched;
    callsRef.current = calls;
    atEndRef.current = atEnd;
    questionRef.current = question;

    useEffect(() => {
        document.title = `${t('calls.title')} — ${t('brand')}`;
    }, [language]);

    const watchCall = useCallback(async callId => {
        watchingRef.current?.abort();
        const controller = new AbortController();
        watchingRef.current = controller;
        const { signal } = controller;

        for (let wait = 1000; !signal.aborted && aliveRef.current; wait = Math.min(wait * 2, 15_000)) {
            try {
                for await (const event of streamCall(callId, { signal })) {
                    if (signal.aborted || !aliveRef.current) return;
                    setLost(false);
                    wait = 1000;
                    if (event.call) {
                        setWatched(prev => {
                            const next = markCallHeard({ ...event.call, modelName: prev?.modelName || event.call.modelName });
                            watchedRef.current = next;
                            return next;
                        });
                    }
                    if (event.turn !== undefined) {
                        setTurns(prev => {
                            const next = prev.slice();
                            if (event.is) next[event.turn] = event.is;
                            else {
                                const before = next[event.turn] || { role: 'assistant', text: '', thinking: '' };
                                next[event.turn] = { ...before, text: before.text + event.add.text, thinking: before.thinking + event.add.thinking };
                            }
                            return next;
                        });
                    }
                }
                if (signal.aborted || !aliveRef.current) return;
                if (!isCallRunning(watchedRef.current)) return void refreshRef.current?.();
            } catch (error) {
                if (signal.aborted || !aliveRef.current) return;
                if (error.status) {
                    setWatched(prev => (prev ? { ...prev, status: 'failed', error: error.message } : prev));
                    return;
                }
            }
            setLost(true);
            await new Promise(resolve => {
                const done = () => { clearTimeout(retryTimer); resolve(); };
                const retryTimer = setTimeout(() => { signal.removeEventListener('abort', done); resolve(); }, wait);
                signal.addEventListener('abort', done, { once: true });
            });
        }
    }, []);

    const choose = useCallback(id => {
        const call = callsRef.current.find(c => c.id === id);
        setPanelOpen(true);
        if (!call || id === watchedRef.current?.id) return;
        watchedRef.current = call;
        setWatched(call);
        history.replaceState(null, '', `/calls?id=${encodeURIComponent(id)}`);
        const active = isCallRunning(call);
        atEndRef.current = goesOnRef.current = active;
        setAtEnd(active);
        setLost(false);
        setAskProblem('');
        setTurns([]);
        if (logRef.current) logRef.current.scrollTop = 0;
        void watchCall(id);
    }, [watchCall]);

    const refreshRef = useRef(null);
    const refresh = useCallback(async () => {
        clearTimeout(timerRef.current);
        if (!aliveRef.current) return;
        let foundCalls = callsRef.current;
        try {
            const data = await fetchCalls();
            if (!aliveRef.current) return;
            foundCalls = (data.calls || []).map(markCallHeard);
            callsRef.current = foundCalls;
            setCalls(foundCalls);
            setLoaded(true);
            setProblem('');
        } catch (error) {
            if (!aliveRef.current) return;
            setProblem(error.message);
        }
        if (!document.hidden && aliveRef.current) {
            timerRef.current = setTimeout(() => { void refresh(); }, LIST_EVERY);
        }
        const nextRunning = foundCalls.find(isCallRunning);
        if (!watchedRef.current) {
            const named = new URLSearchParams(location.search).get('id');
            const first = foundCalls.find(({ id }) => id === named) || (matchMedia('(min-width: 821px)').matches && foundCalls[0]);
            if (first) choose(first.id);
        } else if (goesOnRef.current && !isCallRunning(watchedRef.current) && nextRunning && atEndRef.current && !questionRef.current && document.activeElement !== questionElRef.current) {
            choose(nextRunning.id);
        }
    }, [choose]);
    refreshRef.current = refresh;

    useEffect(() => {
        aliveRef.current = true;
        void refresh();
        const onVisibility = () => { if (aliveRef.current && !document.hidden) void refresh(); };
        document.addEventListener('visibilitychange', onVisibility);
        const ticking = setInterval(() => {
            if (callsRef.current.some(isCallRunning) || isCallRunning(watchedRef.current)) setTick(n => n + 1);
        }, 1000);
        return () => {
            aliveRef.current = false;
            watchingRef.current?.abort();
            clearTimeout(timerRef.current);
            clearInterval(ticking);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [refresh]);

    useEffect(() => {
        if (atEnd && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
    }, [turns, watched, atEnd]);

    const wanted = useMemo(() => {
        const words = fold(filter).split(/\s+/u).filter(Boolean);
        return calls.filter(c => words.every(w => fold(`${Object.values(named(c)).join(' ')} ${c.modelName}`).includes(w)));
    }, [calls, filter]);

    const grouped = useMemo(() => {
        const map = new Map();
        for (const call of wanted) {
            const day = isCallRunning(call) ? t('calls.running') : dayOf(call.at);
            if (!map.has(day)) map.set(day, []);
            map.get(day).push(call);
        }
        return [...map.entries()];
    }, [wanted]);

    async function handleAsk(event) {
        event.preventDefault();
        const text = question.trim();
        const id = watched?.id;
        if (!id || !text || asking || isCallRunning(watched)) return;
        setAsking(true);
        goesOnRef.current = false;
        setAskProblem('');
        try {
            await askCall(id, text);
            if (watchedRef.current?.id !== id) return;
            setQuestion('');
            setAtEnd(true);
            void watchCall(id);
            void refresh();
        } catch (error) {
            if (watchedRef.current?.id === id) setAskProblem(error.message);
        } finally {
            if (aliveRef.current) setAsking(false);
        }
    }

    const noteText = problem || (!loaded ? '' : !calls.length ? t('calls.empty') : !wanted.length ? t('calls.noMatch') : '');
    const lastTurn = turns.at(-1);
    const answering = lastTurn?.role === 'assistant';
    const watchedRunning = isCallRunning(watched);
    const watchedMeta = watched ? named(watched) : { name: '', book: '' };

    let endText = '';
    if (watched) {
        if (watchedRunning) {
            endText = lost ? t('calls.lost') : !answering ? t('calls.waiting') : !lastTurn.text && !lastTurn.tools ? t('calls.thinking') : '';
        } else {
            const { status, usage, error } = watched;
            const read = usage ? usage.input + usage.cacheRead + usage.cacheWrite : 0;
            endText = [
                t(`calls.${status}`),
                ...(watched.ms === undefined ? [] : [took(watched)]),
                ...(read ? [t('calls.tokens', { input: formatNum(read, locale()), output: formatNum(usage.output, locale()) })] : []),
                ...(usage?.cacheRead ? [t('calls.cached', { cached: formatNum(usage.cacheRead, locale()) })] : []),
                ...(error ? [error] : [])
            ].join(' · ');
        }
    }

    return (
        <div className="library-shell calls-shell">
            <TopBar current="/calls" />
            <main
                id="calls-view"
                aria-labelledby="calls-title"
                className={[calls.length ? 'has-calls' : '', panelOpen ? 'is-open' : ''].filter(Boolean).join(' ')}
            >
                <div id="calls-shelf">
                    <div id="calls-title" role="heading" aria-level={1}>{t('calls.title')}</div>
                    <input
                        type="search"
                        id="calls-filter"
                        hidden={!calls.length}
                        placeholder={t('calls.filter')}
                        aria-label={t('calls.filter')}
                        value={filter}
                        onChange={event => setFilter(event.target.value)}
                    />
                    <p id="calls-note" role="status" className={problem ? 'is-failed' : ''}>{noteText}</p>
                    <div id="calls-list">
                        {grouped.map(([day, list]) => (
                            <section key={day}>
                                <h2 className="calls-day">{day}</h2>
                                <ul>
                                    {list.map(call => {
                                        const { name, book } = named(call);
                                        const active = isCallRunning(call);
                                        return (
                                            <li key={call.id}>
                                                <button
                                                    ref={node => {
                                                        if (node) rowRefs.current.set(call.id, node);
                                                        else rowRefs.current.delete(call.id);
                                                    }}
                                                    type="button"
                                                    className="call-row"
                                                    aria-current={call.id === watched?.id ? 'true' : undefined}
                                                    title={[book, name, call.modelName].filter(Boolean).join(' · ')}
                                                    onClick={() => choose(call.id)}
                                                >
                                                    <span className="call-name">{name || call.id}</span>
                                                    <span className="call-when">{active ? '' : clock(call.at)}</span>
                                                    <span className="call-book">{book || call.modelName || ''}</span>
                                                    <span className="call-state" data-status={call.status}>
                                                        {call.status === 'done' && call.ms === undefined ? '' : ['running', 'done'].includes(call.status) ? took(call) : t(`calls.${call.status}`)}
                                                    </span>
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </section>
                        ))}
                    </div>
                </div>
                <section id="calls-output" aria-labelledby="calls-name" hidden={!watched}>
                    <header>
                        <button
                            type="button"
                            id="calls-back"
                            onClick={() => {
                                setPanelOpen(false);
                                rowRefs.current.get(watched?.id)?.focus();
                            }}
                        >
                            <Icon name="arrowLeft" /> {t('calls.title')}
                        </button>
                        <h2 id="calls-name">{watched ? (watchedMeta.name || watched.id) : ''}</h2>
                        <p id="calls-about">
                            {watched ? [
                                watchedMeta.book,
                                watched.modelName,
                                watchedRunning ? t('calls.runningFor', { time: took(watched) }) : `${dayOf(watched.at)} ${clock(watched.at)}`,
                                watched.rebuilt && t('calls.rebuilt')
                            ].filter(Boolean).join(' · ') : ''}
                        </p>
                    </header>
                    <div
                        ref={logRef}
                        id="calls-log"
                        role="region"
                        aria-label={t('calls.output')}
                        tabIndex={0}
                        className={watchedRunning ? 'is-running' : ''}
                        onScroll={event => {
                            const el = event.currentTarget;
                            setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
                        }}
                    >
                        {turns.map((turn, idx) => turn && (
                            <CallTurnItem key={idx} turn={turn} modelName={watched?.modelName || ''} />
                        ))}
                        {watched?.status === 'done' && pictureOf(watched) && <img className="call-picture" src={pictureOf(watched)} alt={watched.label} />}
                        <p id="calls-end" role="status" className={watched?.status === 'failed' ? 'is-failed' : ''}>
                            {endText}
                        </p>
                    </div>
                    <form id="calls-form" onSubmit={handleAsk}>
                        <button
                            type="button"
                            id="calls-to-end"
                            hidden={atEnd || !watchedRunning}
                            onClick={() => { setAtEnd(true); logRef.current?.focus(); }}
                        >
                            <Icon name="down" /> {t('calls.toEnd')}
                        </button>
                        <textarea
                            ref={questionElRef}
                            id="calls-question"
                            rows={1}
                            maxLength={8000}
                            placeholder={t(watched && pictureOf(watched) ? 'calls.askPicture' : 'calls.askLabel')}
                            aria-label={t(watched && pictureOf(watched) ? 'calls.askPicture' : 'calls.askLabel')}
                            aria-describedby="calls-form-note"
                            value={question}
                            onChange={event => setQuestion(event.target.value)}
                            onKeyDown={event => {
                                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                                    event.preventDefault();
                                    event.currentTarget.form?.requestSubmit();
                                }
                            }}
                        />
                        <button type="submit" id="calls-send" className="library-primary" disabled={asking || watchedRunning}>
                            {t('calls.ask')}
                        </button>
                        <p id="calls-form-note" role="status" className={askProblem ? 'is-failed' : ''}>
                            {askProblem || t(watchedRunning ? 'calls.askLater' : watched && pictureOf(watched) ? 'calls.askPictureNote' : 'calls.askNote')}
                        </p>
                    </form>
                </section>
            </main>
        </div>
    );
}
