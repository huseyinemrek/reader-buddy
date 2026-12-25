// Main interactive stage of the Library Map: toolbar, canvas network/flow, metro swimlanes, edition comparison, tie card, HUD, and legend.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../../i18n/index.js';
import { clusterColor } from '../../../../../reader-core/map/graph.js';
import { mountNetwork } from '../../../../../reader-core/map/interact.js';
import { constellationLayout, editionLayout, expandedNeighborhood, flowLayout, isCrossBookBridge, overviewNodes } from '../../../../../reader-core/map/layout.js';
import { searchEntries } from '../../../../../reader-core/map/search.js';
import { bookTies, pairKey, strongestFirst, strongestTies } from '../../../../../reader-core/map/ties.js';
import { Icon } from '../../layout/Icon.jsx';
import { formatExplanation } from './DetailCard.jsx';
import { EditionBoard } from './EditionBoard.jsx';
import { MetroBoard } from './MetroBoard.jsx';

export function MapStage({ mapData, storyArcs, fullGraph, selected, onSelect, onOpenDetail, includeEntries, onToggleEntries, shared, onToggleShared, spoilerOn, onToggleSpoiler }) {
    const { entries, mapGroups, edgeMeta } = mapData;
    const shellRef = useRef(null), panRef = useRef(null), hudRef = useRef(null), netRef = useRef(null), layoutsRef = useRef(new Map());
    const metroScrollRef = useRef({ left: 0, top: 0 });

    const [query, setQuery] = useState('');
    const [category, setCategory] = useState('');
    const [aroundOnly, setAroundOnly] = useState(false);
    const [viewMode, setViewMode] = useState('all');
    const [seed, setSeed] = useState(0);
    const [page, setPage] = useState(0);
    const [hoverText, setHoverText] = useState('');
    const [zoomInfo, setZoomInfo] = useState({ pct: 100, atStart: true, atEnd: false });
    const [metroZoom, setMetroZoom] = useState(1);
    const [pairZoom, setPairZoom] = useState(1);
    const [full, setFull] = useState(false);
    const [tieCard, setTieCard] = useState(null);
    const [stageW, setStageW] = useState(960);

    const hasOrdered = useMemo(() => entries.filter(e => e.kind === 'book' && Number.isFinite(e.order)).length >= 2, [entries]);
    const hasMetro = useMemo(() => Boolean(storyArcs?.lanes?.length && storyArcs?.columns?.length >= 2), [storyArcs]);
    const hasShared = useMemo(() => entries.some(e => [...e.links.values()].includes('shared')), [entries]);
    const ties = useMemo(() => bookTies(entries, { shared }), [entries, shared]);
    const booksList = useMemo(() => entries.filter(e => e.kind === 'book'), [entries]);
    const hasStrong = booksList.length > 2 && ties.size > 1;
    const [layoutMode, setLayoutMode] = useState(() => (hasMetro ? 'metro' : hasOrdered ? 'flow' : 'constellation'));

    useEffect(() => {
        setLayoutMode(prev => {
            if (prev === 'metro' && !hasMetro) return hasOrdered ? 'flow' : 'constellation';
            if (prev === 'flow' && !hasOrdered) return hasMetro ? 'metro' : 'constellation';
            return prev;
        });
    }, [hasMetro, hasOrdered]);

    const shortNames = useMemo(() => new Map((storyArcs?.columns || []).map(c => [c.book.id, c.shortTitle])), [storyArcs]);
    const overview = useMemo(() => overviewNodes(entries), [entries]);

    const filtered = useMemo(() => {
        const catId = category === '' ? null : Number(category);
        const found = searchEntries(entries, query, entries);
        const namedMap = new Map(found.map(f => [f.entry.id, f.named]));
        let base;
        if (query.trim()) {
            const set = new Set(found.map(f => f.entry.id));
            // Pull owning books in so matching concepts stay anchored in context.
            for (const f of found) {
                if (f.entry.kind !== 'book') for (const bi of f.entry.ownerBookIds || []) if (entries[bi]) set.add(bi);
            }
            base = entries.filter(e => set.has(e.id));
        } else if (selected && aroundOnly) {
            base = expandedNeighborhood(selected, entries, { includeLocalNotes: false });
        } else {
            base = catId != null ? entries.filter(e => e.category === catId) : overview;
        }
        if (catId != null) base = base.filter(e => e.category === catId || (e.kind === 'book' && query.trim()));
        return { nodes: base, found, namedMap };
    }, [entries, overview, query, category, selected, aroundOnly]);

    const isPaired = useMemo(() => Boolean(category !== '' && !query.trim() && !selected && editionLayout(filtered.nodes, stageW)), [category, query, selected, filtered.nodes, stageW]);
    const isMetro = layoutMode === 'metro' && hasMetro && !isPaired;
    const isFlow = layoutMode === 'flow' && hasOrdered && !isPaired;
    const strongOnly = viewMode === 'strong' && hasStrong && !isMetro && !isPaired && !query.trim() && !selected;

    const shownNodes = useMemo(() => {
        const list = strongOnly ? booksList.filter(b => category === '' || b.category === Number(category)) : filtered.nodes;
        return list.filter(n => includeEntries || n.kind === 'book' || n.kind === 'theme');
    }, [strongOnly, booksList, category, filtered.nodes, includeEntries]);

    const shownIds = useMemo(() => new Set(shownNodes.map(n => n.id)), [shownNodes]);
    const strongEdges = useMemo(() => (strongOnly ? strongestTies(ties, shownNodes) : []), [strongOnly, ties, shownNodes]);
    const baseColW = Math.max(stageW < 620 ? 128 : 44, Math.min(stageW < 620 ? 176 : 240, Math.floor((Math.max(320, stageW) - (stageW < 540 ? 116 : stageW < 680 ? 124 : 152)) / Math.max(1, (storyArcs?.columns || []).length))));
    const metroMost = Math.max(1.55, 148 / Math.max(1, baseColW));
    const activeMetroZoom = Math.min(metroMost, Math.max(0.75, metroZoom));

    const openTie = useCallback((a, b, box) => {
        if (!a) { setTieCard(null); return; }
        const meta = edgeMeta.get(pairKey(a.id, b.id));
        if (!meta) return;
        const others = [...edgeMeta.entries()]
            .filter(([key, m]) => key !== pairKey(a.id, b.id) && m.link && ((m.link.from?.book === a.bookIndex && m.link.to?.book === b.bookIndex) || (m.link.from?.book === b.bookIndex && m.link.to?.book === a.bookIndex)))
            .map(([, m]) => m);
        const wide = panRef.current?.clientWidth || stageW, high = panRef.current?.clientHeight || 520;
        const width = Math.min(340, wide - 24), below = box.y1 + box.y2 < high;
        setTieCard({
            a, b, meta, others: others.slice(0, 12),
            style: { width: `${width}px`, left: `${Math.max(12, Math.min(wide - width - 12, (box.x1 + box.x2 - width) / 2))}px`, ...(below ? { top: `${box.y2 + 8}px`, maxHeight: `${Math.max(120, high - box.y2 - 20)}px` } : { bottom: `${high - box.y1 + 8}px`, maxHeight: `${Math.max(120, box.y1 - 20)}px` }) }
        });
    }, [edgeMeta, stageW]);

    const closeTie = useCallback(() => { setTieCard(null); netRef.current?.letGo(); }, []);

    const handlersRef = useRef({});
    handlersRef.current = {
        hover: item => {
            if (!item) { setHoverText(''); return; }
            const kind = t(item.kind === 'book' ? 'wikiMap.book' : item.kind === 'theme' ? 'wikiMap.theme' : item.kind === 'wiki' ? 'wikiMap.wikiEntry' : 'atlas.concept');
            setHoverText(`${item.title} · ${kind} · ${t('atlas.linkCount', { count: item.links.size })}`);
        },
        focus: item => { if (!item) { setPage(0); onSelect(null); } else { setPage(0); onSelect(item); } },
        click: item => { setPage(0); onSelect(item === selected ? null : item); },
        open: item => onOpenDetail(item),
        tie: openTie,
        zoom: (pct, atStart, atEnd) => setZoomInfo({ pct, atStart, atEnd }),
        hudBoxes: (W, H) => {
            const h = hudRef.current?.offsetHeight || 48;
            return [{ x1: W - 280, x2: W, y1: H - h - 10, y2: H }, { x1: 0, x2: Math.min(300, W * 0.4), y1: H - h - 10, y2: H }, { x1: 0, x2: 190, y1: 0, y2: 52 }];
        }
    };

    useEffect(() => {
        const pan = panRef.current;
        if (!pan) return;
        const net = mountNetwork(pan, {
            label: t('wikiMap.networkLabel'),
            hover: item => handlersRef.current.hover(item),
            focus: item => handlersRef.current.focus(item),
            click: item => handlersRef.current.click(item),
            open: item => handlersRef.current.open(item),
            tie: (a, b, box) => handlersRef.current.tie(a, b, box),
            zoom: (pct, s, e) => handlersRef.current.zoom(pct, s, e),
            hudBoxes: (W, H) => handlersRef.current.hudBoxes(W, H)
        });
        netRef.current = net;
        const ro = new ResizeObserver(() => {
            setStageW(pan.clientWidth || 960);
            net.resize();
        });
        ro.observe(pan);
        setStageW(pan.clientWidth || 960);
        return () => { ro.disconnect(); net.dispose(); netRef.current = null; };
    }, []);

    useEffect(() => {
        const onFull = () => setFull(Boolean(document.fullscreenElement === shellRef.current));
        document.addEventListener('fullscreenchange', onFull);
        return () => document.removeEventListener('fullscreenchange', onFull);
    }, []);

    const toggleFull = async () => {
        const next = !full;
        setFull(next);
        try {
            if (next && shellRef.current?.requestFullscreen) await shellRef.current.requestFullscreen();
            else if (!next && document.fullscreenElement) await document.exitFullscreen();
        } catch { /* CSS .is-full covers environments without Fullscreen API */ }
    };

    useEffect(() => {
        const net = netRef.current;
        if (!net) return;
        if (isMetro || isPaired) { net.hide(); return; }
        const cacheKey = `${layoutMode}|${seed}|${strongOnly ? 'S' : 'A'}|${shownNodes.map(n => n.id).join(',')}`;
        let layout = layoutsRef.current.get(cacheKey);
        if (!layout) {
            layout = isFlow ? flowLayout(shownNodes, stageW, 560) : constellationLayout(shownNodes, stageW, 560, true, seed);
            if (layoutsRef.current.size > 16) layoutsRef.current.clear();
            layoutsRef.current.set(cacheKey, layout);
        }
        const firstNamed = filtered.found[0]?.named;
        const list = shownNodes.map(item => {
            const p = layout.positions.get(item.id) || { x: stageW / 2, y: 280 };
            const aside = Boolean(query.trim() && firstNamed && !filtered.namedMap.get(item.id));
            return { item, x: p.x, y: p.y, color: clusterColor(item.category), name: shortNames.get(item.id) || item.title, order: item.order, aside };
        });
        const edges = [];
        if (strongOnly) {
            for (const tie of strongEdges) edges.push({ from: tie.from, to: tie.to, relation: edgeMeta.get(tie.key)?.relation || '', strong: true, shared: false });
        } else {
            const seenPairs = new Set();
            for (const n of shownNodes) {
                for (const [id, type] of n.links) {
                    if (!shownIds.has(id) || type === 'local' || (!shared && type === 'shared')) continue;
                    const key = pairKey(n.id, id);
                    if (seenPairs.has(key)) continue;
                    seenPairs.add(key);
                    edges.push({ from: n.id, to: id, relation: edgeMeta.get(key)?.relation || '', strong: false, shared: type === 'shared' });
                }
            }
        }
        net.show(list, edges, { spineRows: layout.spineRows || [], first: query.trim() ? filtered.found[0]?.entry : null });
    }, [isMetro, isPaired, isFlow, layoutMode, seed, strongOnly, strongEdges, shownNodes, shownIds, stageW, shared, query, filtered, shortNames, edgeMeta]);

    useEffect(() => {
        const net = netRef.current;
        if (!net || isMetro || isPaired) return;
        if (!selected) { net.focus(null); return; }
        const neighbors = [...selected.links.keys()].map(id => entries[id]).filter(Boolean);
        const ordered = strongestFirst(selected, neighbors, { ties, edgeMeta, isBridge: isCrossBookBridge });
        const slice = ordered.slice(page * 25, page * 25 + 25).map(item => ({
            item, color: clusterColor(item.category), name: shortNames.get(item.id) || item.title, order: item.order, relation: edgeMeta.get(pairKey(selected.id, item.id))?.relation || ''
        }));
        net.focus({ item: selected, color: clusterColor(selected.category), name: shortNames.get(selected.id) || selected.title, order: selected.order }, slice);
    }, [selected, page, isMetro, isPaired, entries, ties, edgeMeta, shortNames]);

    const stepZoom = dir => {
        if (isMetro) setMetroZoom(z => Math.min(metroMost, Math.max(0.75, +(Math.min(metroMost, z) + dir * 0.15 * Math.max(1, metroMost / 1.55)).toFixed(2))));
        else if (isPaired) setPairZoom(z => Math.min(2, Math.max(0.75, +(z + dir * 0.25).toFixed(2))));
        else netRef.current?.zoom(dir > 0 ? 1.3 : 1 / 1.3);
    };

    const neighborCount = selected ? selected.links.size : 0;
    const moreLeft = Math.max(0, neighborCount - (page + 1) * 25);
    const activePct = isMetro ? Math.round(activeMetroZoom * 100) : isPaired ? Math.round(pairZoom * 100) : zoomInfo.pct;

    const switchLayout = mode => {
        if (isMetro && panRef.current) metroScrollRef.current = { left: panRef.current.scrollLeft, top: panRef.current.scrollTop };
        setLayoutMode(mode);
        onSelect(null);
        setPage(0);
        closeTie();
        if (mode === 'metro' && panRef.current) requestAnimationFrame(() => { if (panRef.current) { panRef.current.scrollLeft = metroScrollRef.current.left; panRef.current.scrollTop = metroScrollRef.current.top; } });
    };

    return (
        <div
            ref={shellRef}
            className={`wiki-map-shell${full ? ' is-full' : ''}`}
            onKeyDown={e => {
                if (e.key !== 'Escape') return;
                if (tieCard) { closeTie(); e.stopPropagation(); }
                else if (selected) { onSelect(null); e.stopPropagation(); }
                else if (full) { void toggleFull(); e.stopPropagation(); }
            }}
        >
            <div className="wiki-map-toolbar">
                <div className="wiki-tools">
                    <div className="wiki-search-field">
                        <Icon name="search" className="icon wiki-search-icon" />
                        <input type="search" value={query} placeholder={t('atlas.searchAll')} aria-label={t('wiki.searchEntryLabel')} onChange={e => { setQuery(e.target.value); onSelect(null); setPage(0); }} />
                    </div>
                    <select className="wiki-category-select" value={category} aria-label={t('wiki.chooseCategory')} onChange={e => { setCategory(e.target.value); onSelect(null); setPage(0); }}>
                        <option value="">{t('wikiMap.allCategories')}</option>
                        {mapGroups.map((g, i) => <option key={`${g.title}-${i}`} value={String(i)}>{g.title}</option>)}
                    </select>
                    <div className="wiki-zoom">
                        <button type="button" aria-label={t('wiki.zoomOut')} disabled={isMetro ? activeMetroZoom <= 0.75 : isPaired ? pairZoom <= 0.75 : zoomInfo.atStart} onClick={() => stepZoom(-1)}>−</button>
                        <button type="button" className="wiki-zoom-fit" aria-label={t('wiki.fitMap')} onClick={() => { if (isMetro) setMetroZoom(1); else if (isPaired) setPairZoom(1); else netRef.current?.fit(); }}>{t('common.percent', { value: activePct })}</button>
                        <button type="button" aria-label={t('wiki.zoomIn')} disabled={isMetro ? activeMetroZoom >= metroMost : isPaired ? pairZoom >= 2 : zoomInfo.atEnd} onClick={() => stepZoom(1)}>+</button>
                    </div>
                </div>
                <div className="wiki-filters">
                    {hasShared && <label><input type="checkbox" checked={shared} onChange={e => onToggleShared(e.target.checked)} />{t('wikiMap.showShared')}</label>}
                    <label><input type="checkbox" checked={includeEntries} onChange={e => onToggleEntries(e.target.checked)} />{t('wiki.includeWikiEntries')}</label>
                    {onToggleSpoiler && <label><input type="checkbox" checked={spoilerOn} onChange={e => onToggleSpoiler(e.target.checked)} />{t('wiki.spoilerFreeMap')}</label>}
                    {selected && <label><input type="checkbox" checked={aroundOnly} onChange={e => setAroundOnly(e.target.checked)} />{t('wikiMap.onlyAround', { title: selected.title })}</label>}
                </div>
            </div>

            <div className="wiki-stage-frame">
                <div className="wiki-map-selection">
                    <span className="wiki-map-name">{hoverText || (selected ? `${selected.title} · ${t('atlas.linkCount', { count: selected.links.size })}` : t(isMetro ? 'wikiMap.lanesHint' : 'wikiMap.hint'))}</span>
                    {selected && neighborCount > 25 && (
                        <button type="button" onClick={() => setPage(p => (moreLeft > 0 ? p + 1 : 0))}>
                            {moreLeft > 0 ? t('wikiMap.more', { count: moreLeft }) : t('wikiMap.strongestAgain')}
                        </button>
                    )}
                    {selected && <button type="button" onClick={() => { onSelect(null); setPage(0); }}>{t('wiki.overview')}</button>}
                    {selected && <button type="button" className="wiki-map-open" onClick={() => onOpenDetail(selected)}>{t('wikiMap.toText')}</button>}
                </div>

                <div ref={panRef} className={`wiki-pan${isMetro ? ' is-metro' : ''}${isPaired ? ' is-comparing' : ''}`}>
                    {hasStrong && !isMetro && !isPaired && !query.trim() && !selected && (
                        <div className="wiki-view-switch" role="group" aria-label={t('wikiMap.view')}>
                            <button type="button" className="wiki-layout-btn" aria-pressed={String(viewMode === 'all')} onClick={() => setViewMode('all')}>{t('wikiMap.viewAll')}</button>
                            <button type="button" className="wiki-layout-btn" aria-pressed={String(viewMode === 'strong')} onClick={() => setViewMode('strong')}>{t('wikiMap.viewStrong')}</button>
                        </div>
                    )}
                    {isMetro && (
                        <MetroBoard
                            storyArcs={storyArcs}
                            shownIds={shownIds}
                            vw={stageW}
                            term={query.trim()}
                            categoryVal={category}
                            zoom={activeMetroZoom}
                            selectedId={selected?.id}
                            onPickStop={entry => { onSelect(entry); onOpenDetail(entry); }}
                            onFocusBook={book => { setLayoutMode('constellation'); onSelect(book); }}
                            onHoverText={setHoverText}
                        />
                    )}
                    {isPaired && (
                        <EditionBoard nodes={filtered.nodes} width={stageW} zoom={pairZoom} shared={shared} onSelect={onSelect} onOpen={onOpenDetail} />
                    )}
                    {tieCard && (
                        <section className="wiki-tie-card" style={tieCard.style} aria-label={t('wikiMap.tie')}>
                            <button type="button" className="wiki-tie-close" aria-label={t('common.close')} onClick={closeTie}>×</button>
                            <h4>{tieCard.meta.relation || `${tieCard.a.title} ↔ ${tieCard.b.title}`}</h4>
                            <p className="wiki-tie-why">{formatExplanation(tieCard.meta.why, fullGraph)}</p>
                            {tieCard.others.length > 0 && (
                                <details>
                                    <summary>{t('wikiMap.moreTies', { count: tieCard.others.length })}</summary>
                                    {tieCard.others.map((o, idx) => (
                                        <button key={idx} type="button" className="wiki-tie-other" onClick={() => {
                                            const id = o.link ? (mapData.resolveNodeId(o.link.from) ?? mapData.resolveNodeId(o.link.to)) : null;
                                            closeTie();
                                            onSelect((id != null && entries[id]) || tieCard.a);
                                        }}>
                                            {o.relation || t('wikiMap.tie')}
                                            <small>{formatExplanation(o.why, fullGraph)}</small>
                                        </button>
                                    ))}
                                </details>
                            )}
                        </section>
                    )}
                </div>

                <div ref={hudRef} className={`wiki-canvas-hud${isMetro ? ' is-metro' : ''}`}>
                    {!isMetro && !isPaired && (
                        <div className="wiki-hud-keys" aria-hidden="true">
                            <span className="wiki-key-item"><i className="wiki-key-book" />{t('wikiMap.book')}</span>
                            {entries.some(e => e.kind === 'theme') && <span className="wiki-key-item"><i className="wiki-key-theme" style={{ '--dot': clusterColor(entries.find(e => e.kind === 'theme')?.category) }} />{t('wikiMap.themeKey')}</span>}
                            <span className="wiki-key-item"><i className="wiki-key-note" />{t('atlas.concept')}</span>
                            <span className="wiki-key-item"><i className="wiki-key-wiki" />Wiki</span>
                        </div>
                    )}
                    <div className="wiki-hud-actions">
                        {(hasMetro || hasOrdered) && (
                            <div className="wiki-layout-switch" role="group" aria-label={t('wikiMap.layout')}>
                                {hasMetro && <button type="button" className="wiki-layout-btn" aria-pressed={String(layoutMode === 'metro')} title={t('wikiMap.lanesTitle')} onClick={() => switchLayout('metro')}>{t('wiki.layoutMetro')}</button>}
                                {hasOrdered && <button type="button" className="wiki-layout-btn" aria-pressed={String(layoutMode === 'flow')} title={t('wikiMap.flowTitle')} onClick={() => switchLayout('flow')}>{t('wiki.layoutFlow')}</button>}
                                <button type="button" className="wiki-layout-btn" aria-pressed={String(layoutMode === 'constellation')} title={t('wikiMap.networkTitle')} onClick={() => switchLayout('constellation')}>{t('wiki.layoutConstellation')}</button>
                            </div>
                        )}
                        {!isMetro && !isFlow && !isPaired && (
                            <button type="button" className="wiki-hud-btn" title={t('wikiMap.shuffle')} aria-label={t('wikiMap.shuffle')} onClick={() => { setSeed(s => (s + 1) % 1000); onSelect(null); }}>
                                <Icon name="refresh" />
                            </button>
                        )}
                        <button type="button" className="wiki-hud-btn" title={t('wikiMap.center')} aria-label={t('wikiMap.center')} onClick={() => { if (isMetro) setMetroZoom(1); else if (isPaired) setPairZoom(1); else netRef.current?.fit(); }}>
                            <Icon name="scan" />
                        </button>
                        <button type="button" className="wiki-hud-btn is-full" onClick={() => void toggleFull()}>
                            <Icon name="display" />
                            <span>{t(full ? 'wikiMap.leaveFull' : 'wikiMap.full')}</span>
                        </button>
                    </div>
                </div>
            </div>

            <div className="wiki-map-footer">
                <div className="wiki-map-caption">
                    <span>{t('wiki.mapLegendLine')}</span>
                    <span>{[t('atlas.bookCount', { count: booksList.length }), t('atlas.conceptCount', { count: mapData.conceptNoteCount }), t('atlas.linkCount', { count: fullGraph?.links?.length || 0 })].join(' · ')}</span>
                </div>
                <div className="wiki-legend">
                    {mapGroups.map((grp, i) => (
                        <button key={`${grp.title}-${i}`} type="button" className="wiki-legend-chip" style={{ '--dot': clusterColor(i) }} aria-pressed={String(category === String(i))} onClick={() => { setCategory(c => (c === String(i) ? '' : String(i))); onSelect(null); }}>
                            {grp.title}
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
}
