// Story-arc / theme swimlanes board: books in reading order as columns, continuous arcs as rows.
import { useMemo, useState } from 'react';
import { t } from '../../../i18n/index.js';
import { clusterColor } from '../../../../../reader-core/map/graph.js';
import { ribbonPath } from '../../../../../reader-core/map/layout.js';
import { holdsWords } from '../../../../../reader-core/map/search.js';

export function MetroBoard({ storyArcs, shownIds, vw, term, categoryVal, zoom, selectedId, onPickStop, onFocusBook, onHoverText }) {
    const [pinnedLane, setPinnedLane] = useState(null);
    const [hoverLane, setHoverLane] = useState(null);

    const catId = categoryVal === '' ? null : Number(categoryVal);
    const { activeCols, filteredLanes } = useMemo(() => {
        const lanes = [], activeBookIds = new Set();
        for (const lane of storyArcs.lanes || []) {
            const laneMatches = !term || holdsWords(`${lane.title} ${lane.summary || ''}`, term);
            const stops = lane.stops.filter(s => {
                if (!shownIds.has(s.entry.id) && !shownIds.has(s.bookEntry?.id)) return false;
                if (catId != null && s.bookEntry?.category !== catId && s.entry.category !== catId) return false;
                return !term || laneMatches || holdsWords(`${s.entry.title} ${s.entry.keywords || ''} ${s.why || ''}`, term);
            });
            const distinctCols = new Set(stops.map(s => s.col)).size;
            if (distinctCols < 2 && (!term || !stops.length)) continue;
            for (const s of stops) if (s.bookEntry) activeBookIds.add(s.bookEntry.id);
            lanes.push({ ...lane, stops, activeBookCount: distinctCols });
        }
        const cols = (storyArcs.columns || []).filter(c => shownIds.has(c.book.id) && (catId == null || c.book.category === catId || activeBookIds.has(c.book.id)));
        return { activeCols: cols, filteredLanes: lanes };
    }, [storyArcs, shownIds, catId, term]);

    if (!activeCols.length || !filteredLanes.length) {
        return <div className="wiki-metro-empty">{t('wikiMap.noLanes', { network: t('wiki.layoutConstellation') })}</div>;
    }

    const colIdxByOrig = new Map(activeCols.map((c, idx) => [c.col, idx]));
    const headerW = vw < 540 ? 116 : vw < 680 ? 124 : 152;
    const minColW = vw < 620 ? 128 : 44, maxColW = vw < 620 ? 176 : 240;
    const baseColW = Math.max(minColW, Math.min(maxColW, Math.floor((Math.max(320, vw) - headerW) / activeCols.length)));
    const colW = Math.floor(baseColW * zoom);
    const isTight = colW < 92, labelLines = colW >= 128 ? 2 : 3;
    const gridW = activeCols.length * colW, boardW = headerW + gridW;
    const labelH = labelLines * 14 + 8, topPad = isTight ? 24 : labelH + 18, firstGap = isTight ? 24 : 40, labelGap = isTight ? 24 : labelH + 36;
    const laneHeight = n => (n <= 1 ? Math.max(94, topPad * 2 + 6) : n === 2 ? topPad + firstGap + topPad : topPad + firstGap + (n - 2) * labelGap + topPad);
    const activeLaneId = hoverLane || pinnedLane;

    return (
        <div
            className={`wiki-metro-board${isTight ? ' is-tight' : ''}${activeLaneId ? ' has-lane-focus' : ''}`}
            style={{ width: `${boardW}px`, '--metro-head-w': `${headerW}px`, '--metro-col-w': `${colW}px`, '--metro-lines': labelLines }}
        >
            <div className="wiki-metro-head">
                <div className="wiki-metro-corner">
                    <strong>{t(storyArcs.authored ? 'wikiMap.plot' : 'wikiMap.themeLine')}</strong>
                    <span>{t('wikiMap.lineCount', { count: filteredLanes.length })} · {t('atlas.bookCount', { count: activeCols.length })}</span>
                </div>
                <div className="wiki-metro-cols" style={{ width: `${gridW}px` }}>
                    {activeCols.map((col, idx) => (
                        <button
                            key={col.book.id}
                            type="button"
                            className="wiki-metro-col-head"
                            style={{ left: `${idx * colW}px`, width: `${colW}px`, '--dot': clusterColor(col.book.category) }}
                            title={t('wikiMap.focusBook', { title: col.fullTitle })}
                            onClick={() => onFocusBook(col.book)}
                        >
                            <span className="wiki-metro-col-orb">{col.order ?? ''}</span>
                            <span className="wiki-metro-col-title">{col.shortTitle}</span>
                        </button>
                    ))}
                </div>
            </div>

            <div className="wiki-metro-body">
                <div className="wiki-metro-guides" aria-hidden="true" style={{ left: `${headerW}px`, width: `${gridW}px` }}>
                    {activeCols.map((col, idx) => <span key={col.book.id} className="wiki-metro-guide" style={{ left: `${(idx + 0.5) * colW}px` }} />)}
                </div>

                {filteredLanes.map(lane => {
                    const color = clusterColor(lane.colorIndex);
                    const byCol = new Map(), mapped = [];
                    for (const s of lane.stops) {
                        const cIdx = colIdxByOrig.get(s.col);
                        if (cIdx == null) continue;
                        const item = { ...s, cIdx };
                        if (!byCol.has(cIdx)) byCol.set(cIdx, []);
                        byCol.get(cIdx).push(item);
                        mapped.push(item);
                    }
                    mapped.sort((a, b) => a.cIdx - b.cIdx || a.entry.id - b.entry.id);
                    const laneH = laneHeight(Math.max(1, ...[...byCol.values()].map(arr => arr.length)));
                    let prevCol = -99, prevBelow = true;
                    const pts = mapped.map(s => {
                        const group = byCol.get(s.cIdx), slot = group.indexOf(s), x = (s.cIdx + 0.5) * colW;
                        let y = laneH / 2, above = false;
                        if (group.length > 1) {
                            const off = (laneH - laneHeight(group.length)) / 2;
                            y = slot === 0 ? off + topPad : off + topPad + firstGap + (slot - 1) * labelGap;
                            above = slot === 0;
                        } else above = s.cIdx - prevCol <= 1 ? prevBelow : false;
                        prevCol = s.cIdx; prevBelow = !above;
                        return { ...s, x, y, above };
                    });

                    return (
                        <div
                            key={lane.id}
                            className={`wiki-metro-lane${activeLaneId === lane.id ? ' is-lane-active' : ''}`}
                            style={{ minHeight: `${laneH}px`, '--lane-color': color }}
                        >
                            <button
                                type="button"
                                className="wiki-metro-lane-head"
                                title={lane.summary || lane.title}
                                onMouseEnter={() => { setHoverLane(lane.id); onHoverText?.(`${lane.title}${lane.summary ? ` · ${lane.summary}` : ''}`); }}
                                onMouseLeave={() => { setHoverLane(null); onHoverText?.(''); }}
                                onClick={() => { setPinnedLane(cur => (cur === lane.id ? null : lane.id)); if (lane.entry) onPickStop(lane.entry); }}
                            >
                                <strong>{lane.title}</strong>
                                <span>{t('atlas.bookCount', { count: lane.activeBookCount })} · {t('wikiMap.stops', { count: lane.stops.length })}</span>
                            </button>
                            <div className="wiki-metro-track" style={{ width: `${gridW}px`, height: `${laneH}px` }}>
                                <svg className="wiki-metro-svg" viewBox={`0 0 ${gridW} ${laneH}`} aria-hidden="true">
                                    {pts.slice(1).map((b, i) => {
                                        const a = pts[i], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
                                        return (
                                            <g key={`${a.entry.id}-${b.entry.id}`}>
                                                <path d={ribbonPath(a, b)} className="wiki-metro-line" />
                                                {b.x - a.x >= 44 && <path d={`M${(mx - 3.5).toFixed(1)} ${(my - 3.5).toFixed(1)} L${(mx + 2.5).toFixed(1)} ${my.toFixed(1)} L${(mx - 3.5).toFixed(1)} ${(my + 3.5).toFixed(1)}`} className="wiki-metro-chevron" />}
                                            </g>
                                        );
                                    })}
                                </svg>
                                {pts.map(pt => {
                                    const colMeta = activeCols[pt.cIdx];
                                    const tip = `${pt.entry.title} (${colMeta.fullTitle})${pt.why ? `\n${pt.why}` : ''}`;
                                    return (
                                        <button
                                            key={pt.entry.id}
                                            type="button"
                                            className={`wiki-metro-stop ${pt.above ? 'is-above' : 'is-below'}${selectedId === pt.entry.id ? ' is-selected' : ''}`}
                                            style={{ left: `${pt.x.toFixed(1)}px`, top: `${pt.y.toFixed(1)}px` }}
                                            title={tip}
                                            onMouseEnter={() => { setHoverLane(lane.id); onHoverText?.(`${colMeta.shortTitle} · ${pt.entry.title}${pt.relation ? ` — ${pt.relation}` : pt.why ? ` — ${pt.why.slice(0, 110)}` : ''}`); }}
                                            onMouseLeave={() => { setHoverLane(null); onHoverText?.(''); }}
                                            onClick={() => { setPinnedLane(lane.id); onPickStop(pt.entry); }}
                                        >
                                            <span className="wiki-metro-dot" />
                                            <span className="wiki-metro-stop-label">{pt.entry.title}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    );
                })}
            </div>
            {!storyArcs.authored && <div className="wiki-metro-foot">{t('wikiMap.autoLanes', { action: t('atlas.updateMap') })}</div>}
        </div>
    );
}
