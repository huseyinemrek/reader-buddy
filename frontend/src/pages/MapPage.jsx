// Library Map (Atlas) page (/wiki?library): settings drawer, progress/quota alerts, context maps, spoiler bar, stage, detail card, drawers, and visual preview.
import { useEffect, useMemo, useRef, useState } from 'react';
import { locale, t } from '../i18n/index.js';
import { useLocale } from '../hooks/useLocale.js';
import { filterMapForSpoilers, normalizeBookCutoff } from '../../../reader-core/map/filter.js';
import { buildMapEntries, buildStoryArcLanes, computeContextMaps, computeCrossMapLinks, sliceGraphToMap } from '../../../reader-core/map/graph.js';
import { timeLeft } from '../../../reader-core/wiki/work.js';
import { TopBar } from '../components/layout/TopBar.jsx';
import { DetailCard } from '../components/wiki/map/DetailCard.jsx';
import { MapDrawers, TopicIndex, VisualPanel } from '../components/wiki/map/MapDrawers.jsx';
import { MapSettings } from '../components/wiki/map/MapSettings.jsx';
import { MapShelf } from '../components/wiki/map/MapShelf.jsx';
import { MapStage } from '../components/wiki/map/MapStage.jsx';
import { SpoilerBar } from '../components/wiki/map/SpoilerBar.jsx';
import { useMapData } from '../components/wiki/map/useMapData.js';
import { toast } from '../../../reader-core/ui.js';

export function MapPage() {
    useLocale();
    const {
        data, accounts, versions, vault, snapshot, setSnapshot, pulledLimits, setPulledLimits,
        loading, error, startMap, classify, switchModel, stopMap, forgetMap,
        openVersion, deleteVersion, setFinishedMany, setHybrid, searchVault
    } = useMapData();

    const toggleRef = useRef(null), stageRef = useRef(null), detailRef = useRef(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [spoilerOn, setSpoilerOn] = useState(false);
    const [includeEntries, setIncludeEntries] = useState(true);
    const [shared, setShared] = useState(true);
    const [activeMapId, setActiveMapId] = useState(null);
    const [selected, setSelected] = useState(null);
    const [reading, setReading] = useState(0);
    const [pendingJump, setPendingJump] = useState(null);

    const activeGraph = snapshot?.graph || data.graph;
    const booksById = useMemo(() => new Map((data.books || []).map(b => [b.id, b])), [data.books]);

    const cutoffs = useMemo(() => {
        if (!spoilerOn || !activeGraph?.documents) return {};
        const out = {};
        for (const doc of activeGraph.documents) {
            if (doc.kind === 'nonfiction') continue;
            const meta = booksById.get(doc.id);
            const pulled = pulledLimits[doc.id];
            if (pulled != null) {
                const isPdf = Boolean(doc.pdf || doc.format === 'pdf');
                const maxVal = isPdf ? Math.max(1, doc.total || 1) : 100;
                out[doc.id] = isPdf
                    ? { pdf: true, unread: false, targetPage: pulled, totalPages: maxVal, wholeBookRatio: pulled / maxVal }
                    : { pdf: false, unread: pulled <= 0, section: null, sectionChar: null, sectionRatio: 1, wholeBookRatio: pulled / 100 };
            } else out[doc.id] = normalizeBookCutoff(meta, { pdf: Boolean(doc.pdf || doc.format === 'pdf'), totalPages: doc.total });
        }
        return out;
    }, [spoilerOn, activeGraph, booksById, pulledLimits]);

    const spoilerResult = useMemo(() => (spoilerOn && activeGraph ? filterMapForSpoilers(activeGraph, cutoffs) : { graph: activeGraph, hiddenNotes: 0, hiddenLinks: 0, hiddenThemes: 0 }), [spoilerOn, activeGraph, cutoffs]);
    const shownFullGraph = spoilerResult.graph;

    const contextMaps = useMemo(() => (shownFullGraph ? computeContextMaps(shownFullGraph) : []), [shownFullGraph]);
    useEffect(() => {
        if (!contextMaps.length) return;
        if (activeMapId && (activeMapId === 'all' || contextMaps.some(m => m.id === activeMapId))) return;
        const urlBook = new URLSearchParams(location.search).get('book');
        const byBook = urlBook && contextMaps.find(m => m.bookIndices.some(i => shownFullGraph?.documents?.[i]?.id === urlBook));
        setActiveMapId((byBook || contextMaps[0]).id);
    }, [contextMaps, activeMapId, shownFullGraph]);

    const activeMap = useMemo(() => (activeMapId === 'all' ? null : contextMaps.find(m => m.id === activeMapId) || contextMaps[0] || null), [contextMaps, activeMapId]);
    const slicedGraph = useMemo(() => (shownFullGraph && activeMap ? sliceGraphToMap(shownFullGraph, activeMap) : shownFullGraph), [shownFullGraph, activeMap]);
    const mapData = useMemo(() => (slicedGraph ? buildMapEntries({ ...slicedGraph, includeEntries }) : null), [slicedGraph, includeEntries]);
    const storyArcs = useMemo(() => (slicedGraph && mapData ? buildStoryArcLanes({ entries: mapData.entries, links: slicedGraph.links || [], themes: slicedGraph.themes || [], resolveNodeId: mapData.resolveNodeId }) : { columns: [], lanes: [], authored: false }), [slicedGraph, mapData]);
    const crossJumps = useMemo(() => (shownFullGraph && activeMap ? computeCrossMapLinks(shownFullGraph, contextMaps, activeMap.id) : []), [shownFullGraph, contextMaps, activeMap]);

    useEffect(() => {
        document.title = `${t('wiki.libraryMap')} · ${t('brand')}`;
    }, []);

    useEffect(() => {
        if (!pendingJump || !mapData) return;
        const docIdx = pendingJump.outBookId ? slicedGraph?.documents?.findIndex(d => d.id === pendingJump.outBookId) : -1;
        const hit = pendingJump.outWikiEntryId != null
            ? mapData.entries.find(e => e.kind === 'wiki' && e.wikiEntry?.id === pendingJump.outWikiEntryId)
            : (pendingJump.outNote != null && docIdx >= 0
                ? mapData.entries.find(e => e.kind === 'note' && e.bookIndex === docIdx && e.noteIndex === pendingJump.outNote)
                : mapData.entries.find(e => e.kind === 'book' && docIdx >= 0 && e.bookIndex === docIdx));
        if (hit) setSelected(hit);
        setPendingJump(null);
    }, [pendingJump, mapData, slicedGraph]);

    const hasFiction = (activeGraph?.documents || []).some(({ kind }) => kind !== 'nonfiction');
    const running = data.state?.status === 'running';
    const progress = data.state?.progress;
    const partial = progress?.bookTotal ? Math.min(0.99, (progress.bookDone || 0) / progress.bookTotal) : 0;
    const pct = progress?.total ? Math.min(100, Math.round((((progress.completed || 0) + partial) / progress.total) * 100)) : 0;
    const linked = accounts.filter(a => a.linked && a.models?.length);
    const quotaAlts = data.state?.status === 'failed' && data.state?.limited ? linked.filter(a => a.id !== data.state.provider) : [];

    const statsLine = activeGraph ? [
        t('atlas.bookCount', { count: activeGraph.documents?.length || 0 }),
        t('atlas.conceptCount', { count: (activeGraph.documents || []).reduce((s, d) => s + (d.duplicateOf ? 0 : (d.notes || []).length), 0) }),
        t('atlas.linkCount', { count: activeGraph.links?.length || 0 }),
        activeGraph.model,
        activeGraph.created ? new Date(activeGraph.created).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
    ].filter(Boolean).join(' · ') : '';

    const show = element => element?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    const openDetail = entry => { setSelected(entry); setReading(n => n + 1); };
    useEffect(() => {
        if (!reading) return;
        detailRef.current?.firstElementChild?.focus({ preventScroll: true });
        show(detailRef.current);
    }, [reading]);

    const handleMarkFinished = (members, idx) => {
        const prevLimits = pulledLimits;
        setPulledLimits(prev => {
            const next = { ...prev };
            members.forEach(m => { delete next[m.bookId]; });
            return next;
        });
        void setFinishedMany(members.map((m, i) => ({ bookId: m.bookId, finished: i <= idx })), prevLimits);
    };

    return (
        <div className="library-shell">
            <TopBar current="/wiki" />
            <main id="wiki-view" className="has-map">
                <MapShelf />
                <div className="map-shell">

                <header className="atlas-heading">
                    <div className="atlas-title-block">
                        <h2>{t('wiki.libraryMap')}</h2>
                        {statsLine && <p className="atlas-info">{statsLine}</p>}
                    </div>
                    <button ref={toggleRef} type="button" className="atlas-update-toggle atlas-primary" aria-expanded={String(settingsOpen)} onClick={() => setSettingsOpen(o => !o)}>
                        {t(running ? 'wiki.productionSettings' : data.state?.status === 'paused' ? 'wiki.resumeMap' : activeGraph ? 'wiki.updateMap' : 'wiki.buildMap')}
                    </button>
                </header>

                {snapshot && (
                    <div className="atlas-snapshot-bar" role="status">
                        <span>{t('atlas.viewingEarlier')} · {new Date(snapshot.created).toLocaleString(locale())}</span>
                        <button type="button" className="atlas-snapshot-back" onClick={() => { setSnapshot(null); setSelected(null); }}>{t('wiki.backToCurrentMap')}</button>
                    </div>
                )}

                {error && <p className="atlas-status is-failed" role="alert">{error}</p>}
                {data.state?.message && (
                    <div className={`atlas-status${data.state.status === 'failed' ? ' is-failed' : ''}`} role="status">
                        <span>{data.state.message}</span>
                        {quotaAlts.length > 0 && (
                            <div className="atlas-quota-alts">
                                {quotaAlts.map(alt => (
                                    <button key={alt.id} type="button" onClick={() => startMap({ provider: alt.id, model: alt.models[0].id, level: alt.models[0].levels?.[0] || '', language: data.state.language, contextMode: data.state.contextMode, ...(Array.isArray(data.state.scopes) ? { scopes: data.state.scopes } : {}) })}>
                                        {alt.name}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {running && (
                    <div className="atlas-running" role="status">
                        <span>{progress?.stage || t('atlas.preparing')}</span>
                        <progress className="atlas-progress" max={100} value={pct} />
                        <span>{t('atlas.booksDone', { done: progress?.completed || 0, total: progress?.total || data.books.length })}</span>
                        {data.state.calls > 0 && <span>{t('atlas.callCount', { count: data.state.calls })}</span>}
                        {data.state.left != null && <span>{timeLeft(data.state.left)}</span>}
                        <button type="button" className="atlas-danger" onClick={() => void stopMap()}>{t('wiki.stop')}</button>
                    </div>
                )}

                <MapSettings
                    open={settingsOpen}
                    onClose={() => setSettingsOpen(false)}
                    toggleRef={toggleRef}
                    data={data}
                    accounts={accounts}
                    onStart={startMap}
                    onClassify={classify}
                    onSwitchModel={switchModel}
                    onStop={stopMap}
                    onForget={forgetMap}
                />

                {!loading && !activeGraph && !running && (
                    <div className="atlas-empty">
                        <strong>{t(data.books.length ? 'wiki.noMap' : 'wiki.noMapBooks')}</strong>
                        <p>{t('wiki.sourcesIntro1')}</p>
                    </div>
                )}

                {activeGraph && mapData && (
                    <>
                        {contextMaps.length > 1 ? (
                            <nav className="wiki-context-maps" aria-label={t('atlas.contextMaps')}>
                                <span className="wiki-context-label">{t('atlas.contextMaps')}</span>
                                {contextMaps.map(cm => (
                                    <button key={cm.id} type="button" className={`wiki-context-tab${cm.isolated ? ' is-isolated' : ''}`} aria-pressed={String(activeMapId === cm.id)} onClick={() => { setActiveMapId(cm.id); setSelected(null); }}>
                                        {cm.title} · {cm.bookIndices.length}
                                    </button>
                                ))}
                                <button type="button" className="wiki-context-tab" aria-pressed={String(activeMapId === 'all')} onClick={() => { setActiveMapId('all'); setSelected(null); }}>{t('atlas.all')} · {shownFullGraph.documents.length}</button>
                            </nav>
                        ) : contextMaps.length === 1 && (
                            <div className="wiki-context-maps">
                                <span className="wiki-context-badge">{contextMaps[0].title} · {contextMaps[0].bookIndices.length}</span>
                                <span className="wiki-context-hint">{t('atlas.contextHint')}</span>
                            </div>
                        )}

                        {spoilerOn && <SpoilerBar
                            graph={activeGraph}
                            booksById={booksById}
                            pulledLimits={pulledLimits}
                            onPull={(id, val) => setPulledLimits(p => ({ ...p, [id]: val }))}
                            onReset={() => setPulledLimits({})}
                            onMarkFinished={handleMarkFinished}
                            hiddenCounts={{ notes: spoilerResult.hiddenNotes, links: spoilerResult.hiddenLinks, themes: spoilerResult.hiddenThemes }}
                        />}

                        <div ref={stageRef}><MapStage
                            mapData={mapData}
                            storyArcs={storyArcs}
                            graph={slicedGraph}
                            fullGraph={shownFullGraph}
                            selected={selected}
                            onSelect={setSelected}
                            onOpenDetail={openDetail}
                            includeEntries={includeEntries}
                            onToggleEntries={setIncludeEntries}
                            shared={shared}
                            onToggleShared={setShared}
                            spoilerOn={spoilerOn}
                            onToggleSpoiler={hasFiction ? setSpoilerOn : null}
                        /></div>

                        <div ref={detailRef} className="atlas-detail-place">
                            <DetailCard
                                key={selected?.id}
                                entry={selected}
                                mapData={mapData}
                                graph={slicedGraph}
                                fullGraph={shownFullGraph}
                                crossJumps={crossJumps}
                                onBack={() => show(stageRef.current)}
                                onSelectNode={openDetail}
                                onJumpMap={jump => { setActiveMapId(jump.targetMap.id); setPendingJump(jump); }}
                            />
                        </div>

                        <MapDrawers
                            graph={activeGraph}
                            versions={versions}
                            activeVersionId={snapshot?.id || null}
                            vault={vault}
                            onOpenVersion={v => openVersion(v).catch(err => toast(err.message))}
                            onDeleteVersion={id => deleteVersion(id).catch(err => toast(err.message))}
                            onSelectBook={idx => {
                                const bookId = activeGraph.documents[idx]?.id;
                                const hit = mapData.entries.find(e => e.kind === 'book' && slicedGraph.documents[e.bookIndex]?.id === bookId);
                                if (hit) openDetail(hit);
                                else if (bookId) { setActiveMapId('all'); setPendingJump({ outBookId: bookId }); }
                            }}
                            onSetHybrid={setHybrid}
                            onSearchVault={searchVault}
                        />

                        <TopicIndex graph={activeGraph} />

                        <VisualPanel graph={shownFullGraph} activeMap={activeMap} accounts={accounts} writer={data.writer} cutoffs={cutoffs} />
                    </>
                )}
                </div>
            </main>
        </div>
    );
}
