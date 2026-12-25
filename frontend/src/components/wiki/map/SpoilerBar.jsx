// What the spoiler limit hides, and the per-series reading-position scrubber bar.
import { t } from '../../../i18n/index.js';
import { groupLibrarySeries } from '../../../../../reader-core/map/series.js';
import { seriesProgress } from '../../../../../reader-core/map/filter.js';

export function SpoilerBar({ graph, booksById, pulledLimits, onPull, onReset, onMarkFinished, hiddenCounts }) {
    const docs = graph?.documents || [];

    const seriesList = groupLibrarySeries(docs.filter(d => d.kind !== 'nonfiction'), graph.series || []);
    const hiddenParts = [
        hiddenCounts.notes && t('atlas.laterConcepts', { count: hiddenCounts.notes }),
        hiddenCounts.themes && t('atlas.themeCount', { count: hiddenCounts.themes }),
        hiddenCounts.links && t('atlas.linkCount', { count: hiddenCounts.links })
    ].filter(Boolean);

    const summary = hiddenParts.length ? t('atlas.hiddenParts', { parts: hiddenParts.join(' · ') }) : t('atlas.nothingHidden');

    return (
        <section className="series-spoiler-bar" aria-label={t('wiki.seriesBarTitle')}>
            <div className="series-spoiler-head">
                <strong>{t('wiki.spoilerFreeMap')}</strong>
                <span className="series-spoiler-meta">{summary}</span>
                {Object.keys(pulledLimits).length > 0 && (
                    <button type="button" className="series-reset-btn" title={t('atlas.resetTitle')} onClick={onReset}>{t('wiki.resetToReadingPos')}</button>
                )}
            </div>
            {seriesList.map(series => {
                const members = series.books.map(m => ({ ...m, meta: booksById.get(m.bookId) || { id: m.bookId, format: m.book.format, progress: 0 } }));
                const prog = seriesProgress(members.map(m => m.meta));
                const active = members[prog.index] || members[0];
                const pdf = Boolean(active.book.pdf || active.book.format === 'pdf');
                const maxVal = pdf ? Math.max(1, active.book.total || active.book.totalPages || 1) : 100;
                const pulled = pulledLimits[active.bookId];
                const currentVal = pulled != null ? pulled : (pdf ? (prog.cutoff.targetPage || 1) : Math.round((prog.cutoff.wholeBookRatio || 0) * 100));
                const readout = pdf ? `${currentVal} / ${maxVal}` : `${Math.round(currentVal)}%`;

                return (
                    <div key={series.key} className="series-spoiler-row">
                        <span className="series-name-pill">{series.name}</span>
                        <div className="series-segments" role="group" aria-label={t('wiki.finishedVolume')}>
                            {members.map((m, idx) => {
                                const state = idx < prog.index || m.meta.finishedAt ? 'done' : idx === prog.index ? 'active' : 'locked';
                                const pct = state === 'active' ? Math.round((currentVal / maxVal) * 100) : 100;
                                return (
                                    <button
                                        key={m.bookId}
                                        type="button"
                                        className="series-seg"
                                        data-state={state}
                                        style={state === 'active' ? { '--read': `${pct}%` } : undefined}
                                        title={m.title}
                                        aria-label={t('atlas.limitOf', { name: m.title })}
                                        aria-pressed={String(state === 'done')}
                                        onClick={() => onMarkFinished(members, idx)}
                                    >
                                        {m.order}
                                    </button>
                                );
                            })}
                        </div>
                        <label className="series-slider-wrap">
                            <span className="series-slider-readout">{readout}</span>
                            <input
                                type="range"
                                min={pdf ? 1 : 0}
                                max={maxVal}
                                value={Math.min(maxVal, Math.max(pdf ? 1 : 0, currentVal))}
                                aria-label={t('wiki.limitSlider')}
                                onChange={e => onPull(active.bookId, Number(e.target.value))}
                            />
                        </label>
                    </div>
                );
            })}
        </section>
    );
}
