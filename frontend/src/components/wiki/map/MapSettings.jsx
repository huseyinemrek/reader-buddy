// Collapsible production drawer for the Library Map: account/model picker (with live switch), language, context mode,
// 1-click full library classification, series/book checklist selection, and start/rebuild/stop/delete actions.
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../../i18n/index.js';
import { chat } from '../../../../../reader-core/bridge.js';
import { groupSeries } from '../../../../../reader-core/order.js';
import { toast } from '../../../../../reader-core/ui.js';
import { ConfirmDialog } from '../../layout/ConfirmDialog.jsx';

const LANGUAGES = ['Türkçe', 'English', 'Deutsch', 'Français', 'Español', 'Italiano', 'Português', 'Русский', 'العربية'];

const levelLabel = level => {
    const key = `chatPanel.levels.${level}`;
    const found = t(key);
    return found === key ? level.charAt(0).toUpperCase() + level.slice(1) : found;
};

function SeriesCheckbox({ checked, indeterminate, disabled, onChange, label }) {
    const ref = useRef(null);
    useEffect(() => { if (ref.current) ref.current.indeterminate = Boolean(indeterminate); }, [indeterminate]);
    return <input ref={ref} type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={onChange} />;
}

export function MapSettings({ open, onClose, toggleRef, data, accounts, onStart, onClassify, onSwitchModel, onStop, onForget }) {
    const panelRef = useRef(null);
    const linked = accounts.filter(a => a.linked && a.models?.length);
    const running = data.state?.status === 'running';

    const [choice, setChoice] = useState(() => {
        const w = data.writer;
        if (w && linked.some(a => a.id === w.provider && a.models.some(m => m.id === w.model))) return w;
        const first = linked[0];
        return first ? { provider: first.id, model: first.models[0].id, level: first.models[0].levels?.[0] || '' } : { provider: '', model: '', level: '' };
    });
    const [language, setLanguage] = useState(data.state?.language || data.graph?.language || 'Türkçe');
    const [contextMode, setContextMode] = useState(data.state?.contextMode || 'stateless');
    const [scopes, setScopes] = useState({});
    const [selected, setSelected] = useState(null);
    const [expandedSeries, setExpandedSeries] = useState({});
    const [webSearch, setWebSearch] = useState(true);
    const [classifying, setClassifying] = useState(false);
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState(null);
    const classifyAbortRef = useRef(null);

    const graphBookIds = useMemo(() => new Set((data.graph?.documents || []).map(d => d.id)), [data.graph]);
    const savedScopeIds = useMemo(() => new Set((data.state?.scopes || []).map(s => s?.id).filter(Boolean)), [data.state?.scopes]);
    const groups = useMemo(() => groupSeries(data.books || []), [data.books]);

    useEffect(() => {
        if (data.state?.language) setLanguage(data.state.language);
        if (data.state?.contextMode) setContextMode(data.state.contextMode);
    }, [data.state?.language, data.state?.contextMode]);

    useEffect(() => {
        if (choice.provider && linked.some(a => a.id === choice.provider)) return;
        const w = data.writer;
        const pick = w && linked.some(a => a.id === w.provider && a.models.some(m => m.id === w.model))
            ? w
            : linked[0] && { provider: linked[0].id, model: linked[0].models[0].id, level: linked[0].models[0].levels?.[0] || '' };
        if (pick) setChoice(pick);
    }, [accounts, data.writer, choice.provider]);

    // Sync kinds from backend (preserving fresh classify results cleanly).
    useEffect(() => {
        const next = {};
        const byId = new Map((data.kinds || []).map(k => [k.id, k]));
        for (const book of data.books || []) {
            const known = byId.get(book.id);
            next[book.id] = { kind: known?.kind || 'unknown', course: known?.course || '', autoCourse: known?.autoCourse || '' };
        }
        setScopes(next);
    }, [data.books, data.kinds]);

    // Default selection: existing map books (or saved paused selection) if present; otherwise all library books.
    useEffect(() => {
        const allIds = (data.books || []).map(b => b.id);
        if (!allIds.length) return;
        const valid = new Set(allIds);
        setSelected(prev => {
            if (prev !== null) return new Set([...prev].filter(id => valid.has(id)));
            if (graphBookIds.size) return new Set(allIds.filter(id => graphBookIds.has(id)));
            if (savedScopeIds.size) return new Set(allIds.filter(id => savedScopeIds.has(id)));
            return new Set(allIds);
        });
    }, [data.books, graphBookIds, savedScopeIds]);

    useEffect(() => {
        if (!open) return;
        const onKey = event => { if (event.key === 'Escape') { onClose(); toggleRef?.current?.focus(); } };
        const el = panelRef.current;
        el?.addEventListener('keydown', onKey);
        return () => el?.removeEventListener('keydown', onKey);
    }, [open, onClose, toggleRef]);

    if (!open) return null;

    const currentAcc = linked.find(a => a.id === choice.provider);
    const currentModel = currentAcc?.models.find(m => m.id === choice.model) || currentAcc?.models[0];
    const currentLevels = currentModel?.levels || [];
    const books = data.books || [];
    const selectedSet = selected || new Set();
    const missingKinds = books.filter(b => !data.kinds?.some(k => k.id === b.id));
    const unknownKinds = books.filter(b => scopes[b.id]?.kind === 'unknown');

    const addedCount = graphBookIds.size ? [...selectedSet].filter(id => !graphBookIds.has(id)).length : 0;
    const removedCount = graphBookIds.size ? [...graphBookIds].filter(id => books.some(b => b.id === id) && !selectedSet.has(id)).length : 0;

    async function handleModelChange(nextProvider, nextModel, nextLevel) {
        const prev = choice;
        const acc = linked.find(a => a.id === nextProvider);
        const mod = acc?.models.find(m => m.id === nextModel) || acc?.models[0];
        if (!mod) return;
        const next = { provider: acc.id, model: mod.id, level: mod.levels?.includes(nextLevel) ? nextLevel : (mod.levels?.[0] || '') };
        setChoice(next);
        if (running) {
            try { await onSwitchModel(next); toast(t('atlas.modelSwitched')); }
            catch { setChoice(prev); }
        }
    }

    async function handleClassify({ all = false } = {}) {
        if (!choice.provider) { chat.open({ accounts: true }); return; }
        classifyAbortRef.current?.abort();
        const ctrl = new AbortController();
        classifyAbortRef.current = ctrl;
        setClassifying(true);
        setBusy(true);
        try {
            const retry = all ? [] : (missingKinds.length ? [] : unknownKinds.map(b => b.id));
            await onClassify({ ...choice, web: webSearch, retry, all }, { signal: ctrl.signal });
            toast(t('atlas.classifyReview', { action: t(data.graph ? 'wiki.updateMap' : 'wiki.buildMap') }));
        } catch (err) {
            if (err?.name !== 'AbortError') throw err;
        } finally {
            if (classifyAbortRef.current === ctrl) classifyAbortRef.current = null;
            setClassifying(false);
            setBusy(false);
        }
    }

    function handleCancelClassify() {
        classifyAbortRef.current?.abort();
    }

    async function handleStart(fullRebuild = false) {
        if (!choice.provider) { chat.open({ accounts: true }); return; }
        const chosenBooks = books.filter(b => selectedSet.has(b.id));
        if (!chosenBooks.length) return;
        const list = chosenBooks.map(b => ({
            id: b.id,
            kind: scopes[b.id]?.kind || 'unknown',
            ...(scopes[b.id]?.kind === 'nonfiction' && scopes[b.id]?.course ? { course: scopes[b.id].course.slice(0, 80) } : {})
        }));
        setBusy(true);
        try { await onStart({ ...choice, language, contextMode, fullRebuild, scopes: list }); }
        finally { setBusy(false); }
    }

    const toggleBook = id => setSelected(prev => {
        const next = new Set(prev || []);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
    });

    const toggleSeries = seriesBooks => setSelected(prev => {
        const next = new Set(prev || []);
        const allOn = seriesBooks.every(b => next.has(b.id));
        for (const b of seriesBooks) {
            if (allOn) next.delete(b.id);
            else next.add(b.id);
        }
        return next;
    });

    const setSeriesKind = (seriesBooks, kind) => setScopes(prev => {
        const next = { ...prev };
        for (const b of seriesBooks) next[b.id] = { ...(next[b.id] || { course: '', autoCourse: '' }), kind };
        return next;
    });

    const renderBookRow = (book, indented = false) => {
        const sc = scopes[book.id] || { kind: 'unknown', course: '', autoCourse: '' };
        const checked = selectedSet.has(book.id);
        const inMap = graphBookIds.has(book.id);
        return (
            <div key={book.id} className={`atlas-scope${indented ? ' is-indented' : ''}${checked ? ' is-selected' : ''}`}>
                <label className="atlas-scope-pick">
                    <input type="checkbox" checked={checked} disabled={running} onChange={() => toggleBook(book.id)} />
                    <span className="atlas-scope-title">{book.title}</span>
                    {inMap && <span className="atlas-in-map-badge">{t('wiki.inCurrentMap')}</span>}
                </label>
                <select
                    aria-label={t('atlas.kindOf', { title: book.title })}
                    value={sc.kind}
                    disabled={running}
                    onChange={e => setScopes(s => ({ ...s, [book.id]: { ...sc, kind: e.target.value } }))}
                >
                    <option value="unknown">{t('atlas.unknownKind')}</option>
                    <option value="fiction">{t('atlas.fiction')}</option>
                    <option value="nonfiction">{t('atlas.nonfiction')}</option>
                </select>
                {sc.kind === 'nonfiction' && (
                    <input
                        type="text"
                        maxLength={80}
                        value={sc.course}
                        disabled={running}
                        aria-label={t('atlas.courseOf', { title: book.title })}
                        placeholder={sc.autoCourse ? t('atlas.autoCourse', { course: sc.autoCourse }) : t('atlas.autoCourseEmpty')}
                        onChange={e => setScopes(s => ({ ...s, [book.id]: { ...sc, course: e.target.value } }))}
                    />
                )}
            </div>
        );
    };

    const seriesGroups = groups.filter(g => g.name);
    const standalone = groups.find(g => !g.name)?.books || [];

    return (
        <section ref={panelRef} className="atlas-update-panel" aria-label={t('wiki.productionSettings')}>
            {linked.length ? (
                <div className="atlas-models">
                    <label>{t('wiki.aiAccount')}
                        <select value={choice.provider} onChange={e => handleModelChange(e.target.value, linked.find(a => a.id === e.target.value)?.models[0]?.id, '')}>
                            {linked.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                    </label>
                    <label>{t('wiki.model')}
                        <select value={choice.model} onChange={e => handleModelChange(choice.provider, e.target.value, choice.level)}>
                            {(currentAcc?.models || []).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                        </select>
                    </label>
                    {currentLevels.length > 0 && (
                        <label>{t('modelMenu.effort')}
                            <select value={currentLevels.includes(choice.level) ? choice.level : currentLevels[0]} onChange={e => handleModelChange(choice.provider, choice.model, e.target.value)}>
                                {currentLevels.map(lv => <option key={lv} value={lv}>{levelLabel(lv)}</option>)}
                            </select>
                        </label>
                    )}
                    <label>{t('wiki.language')}
                        <select value={language} disabled={running} onChange={e => setLanguage(e.target.value)}>
                            {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                        </select>
                    </label>
                </div>
            ) : (
                <div className="atlas-actions">
                    <p>{t('wiki.remarkNoAccount')}</p>
                    <button type="button" className="atlas-primary" onClick={() => chat.open({ accounts: true })}>{t('wiki.connectAi')}</button>
                </div>
            )}

            <div className="atlas-context-mode-row">
                <label>{t('wiki.contextMode')}
                    <select value={contextMode} disabled={running} onChange={e => setContextMode(e.target.value)}>
                        <option value="stateless">{t('wiki.contextStateless')}</option>
                        <option value="auto-compact">{t('wiki.contextAutoCompact')}</option>
                    </select>
                </label>
                <span className="atlas-context-mode-hint">{t(running ? 'wiki.settingsLocked' : 'wiki.contextModeHint')}</span>
            </div>

            <details className="atlas-settings-details" open>
                <summary>{t('wiki.sourcesAndKinds')}</summary>
                <p>{t('wiki.sourcesIntro1')} {t('wiki.sourcesIntro2')}</p>

                {!running && linked.length > 0 && books.length > 0 && (
                    <div className="atlas-step-box">
                        <div className="atlas-step-title">{t('wiki.step1Classify')}</div>
                        <label className="atlas-web-option">
                            <input type="checkbox" checked={webSearch} disabled={busy} onChange={e => setWebSearch(e.target.checked)} />
                            {t('wiki.classifyWeb')}
                        </label>
                        <div className="atlas-actions">
                            {classifying ? (
                                <>
                                    <span>{t('wiki.classifyRunning')}</span>
                                    <button type="button" className="atlas-danger" onClick={handleCancelClassify}>{t('wiki.stop')}</button>
                                </>
                            ) : (
                                <>
                                    {(missingKinds.length > 0 || unknownKinds.length > 0) && (
                                        <button type="button" disabled={busy} onClick={() => handleClassify({ all: false })}>
                                            {t(missingKinds.length ? 'wiki.classifyKinds' : 'wiki.retryKinds')}
                                        </button>
                                    )}
                                    <button type="button" disabled={busy} onClick={() => handleClassify({ all: true })}>
                                        {t('wiki.classifyAll')}
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                )}

                <div className="atlas-step-box">
                    <div className="atlas-select-header">
                        <span className="atlas-step-title">{t('wiki.step2ChooseBooks')}</span>
                        <span className="atlas-select-summary">
                            {t('wiki.selectedSummary', { selected: selectedSet.size, total: books.length })}
                            {addedCount > 0 && <em className="atlas-delta is-add"> {t('wiki.addingCount', { count: addedCount })}</em>}
                            {removedCount > 0 && <em className="atlas-delta is-remove"> {t('wiki.removingCount', { count: removedCount })}</em>}
                        </span>
                    </div>
                    {!running && books.length > 0 && (
                        <div className="atlas-select-tools">
                            <button type="button" onClick={() => setSelected(new Set(books.map(b => b.id)))}>{t('wiki.selectAll')}</button>
                            <button type="button" onClick={() => setSelected(new Set())}>{t('wiki.selectNone')}</button>
                            {graphBookIds.size > 0 && (
                                <button type="button" onClick={() => setSelected(new Set(books.filter(b => graphBookIds.has(b.id)).map(b => b.id)))}>{t('wiki.selectCurrentMap')}</button>
                            )}
                        </div>
                    )}

                    <div className="atlas-books-list">
                        {seriesGroups.map(({ name, books: sBooks }) => {
                            const countOn = sBooks.filter(b => selectedSet.has(b.id)).length;
                            const allOn = countOn === sBooks.length;
                            const someOn = countOn > 0 && !allOn;
                            const openGroup = Boolean(expandedSeries[name]);
                            const distinctKinds = new Set(sBooks.map(b => scopes[b.id]?.kind || 'unknown'));
                            const sharedKind = distinctKinds.size === 1 ? [...distinctKinds][0] : '';
                            const inMapCount = sBooks.filter(b => graphBookIds.has(b.id)).length;
                            return (
                                <div key={`series:${name}`} className="atlas-series-group">
                                    <div className={`atlas-series-row${allOn ? ' is-selected' : ''}`}>
                                        <div className="atlas-series-lead">
                                            <SeriesCheckbox
                                                checked={allOn}
                                                indeterminate={someOn}
                                                disabled={running}
                                                label={name}
                                                onChange={() => toggleSeries(sBooks)}
                                            />
                                            <button
                                                type="button"
                                                className="atlas-series-toggle"
                                                aria-expanded={String(openGroup)}
                                                onClick={() => setExpandedSeries(prev => ({ ...prev, [name]: !prev[name] }))}
                                            >
                                                <span className="atlas-series-caret">{openGroup ? '▾' : '▸'}</span>
                                                <span className="atlas-series-name">{name}</span>
                                                <span className="atlas-series-count">{countOn}/{sBooks.length}</span>
                                                {inMapCount === sBooks.length && <span className="atlas-in-map-badge">{t('wiki.inCurrentMap')}</span>}
                                            </button>
                                        </div>
                                        <select
                                            aria-label={t('atlas.kindOf', { title: name })}
                                            value={sharedKind}
                                            disabled={running}
                                            onChange={e => e.target.value && setSeriesKind(sBooks, e.target.value)}
                                        >
                                            {!sharedKind && <option value="">—</option>}
                                            <option value="unknown">{t('atlas.unknownKind')}</option>
                                            <option value="fiction">{t('atlas.fiction')}</option>
                                            <option value="nonfiction">{t('atlas.nonfiction')}</option>
                                        </select>
                                    </div>
                                    {openGroup && (
                                        <div className="atlas-series-children">
                                            {sBooks.map(book => renderBookRow(book, true))}
                                        </div>
                                    )}
                                </div>
                            );
                        })}

                        {standalone.length > 0 && seriesGroups.length > 0 && (
                            <div className="atlas-standalone-heading">{t('wiki.standaloneBooks')}</div>
                        )}
                        {standalone.map(book => renderBookRow(book, false))}
                    </div>
                </div>
            </details>

            <div className="atlas-actions">
                {running ? (
                    <button type="button" className="atlas-danger" onClick={onStop}>{t('wiki.stop')}</button>
                ) : (
                    <>
                        {linked.length > 0 && (
                            <button type="button" className="atlas-primary" disabled={busy || !selectedSet.size} onClick={() => handleStart(false)}>
                                {t(data.graph ? 'wiki.updateMapCount' : 'wiki.buildMapCount', { count: selectedSet.size })}
                            </button>
                        )}
                        {data.graph && linked.length > 0 && (
                            <button type="button" disabled={busy || !selectedSet.size} onClick={() => setConfirm('rebuild')}>{t('wiki.rebuildFromScratch')}</button>
                        )}
                        {data.state && (
                            <button type="button" className="atlas-danger" disabled={busy} onClick={() => setConfirm('delete')}>{t('wiki.deleteMap')}</button>
                        )}
                    </>
                )}
            </div>

            {confirm === 'rebuild' && (
                <ConfirmDialog title={t('wiki.rebuildFromScratch')} text={t('atlas.askRebuild')} action={t('wiki.rebuildFromScratch')} danger={false} onConfirm={() => handleStart(true)} onClose={() => setConfirm(null)} />
            )}
            {confirm === 'delete' && (
                <ConfirmDialog title={t('wiki.deleteMap')} text={t('atlas.askDelete')} action={t('common.delete')} onConfirm={onForget} onClose={() => setConfirm(null)} />
            )}
        </section>
    );
}
