// Collapsible production drawer for the Library Map: account/model picker (with live switch), language, context mode,
// book kinds & courses, classification, start/rebuild/stop/delete actions.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../i18n/index.js';
import { chat } from '../../../../../reader-core/bridge.js';
import { toast } from '../../../../../reader-core/ui.js';
import { ConfirmDialog } from '../../layout/ConfirmDialog.jsx';

const LANGUAGES = ['Türkçe', 'English', 'Deutsch', 'Français', 'Español', 'Italiano', 'Português', 'Русский', 'العربية'];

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
    const [webSearch, setWebSearch] = useState(true);
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState(null);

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

    useEffect(() => {
        const next = {};
        const byId = new Map((data.kinds || []).map(k => [k.id, k]));
        for (const book of data.books || []) {
            const known = byId.get(book.id);
            next[book.id] = { kind: known?.kind || 'unknown', course: known?.course || '', autoCourse: known?.autoCourse || '' };
        }
        setScopes(prev => {
            const merged = { ...next };
            for (const [id, val] of Object.entries(prev)) if (merged[id]) merged[id] = { ...merged[id], ...val };
            return merged;
        });
    }, [data.books, data.kinds]);

    useEffect(() => {
        if (!open) return;
        const onKey = event => { if (event.key === 'Escape') { onClose(); toggleRef?.current?.focus(); } };
        const el = panelRef.current;
        el?.addEventListener('keydown', onKey);
        return () => el?.removeEventListener('keydown', onKey);
    }, [open, onClose, toggleRef]);

    if (!open) return null;

    const currentAcc = linked.find(a => a.id === choice.provider);
    const missingKinds = (data.books || []).filter(b => !data.kinds?.some(k => k.id === b.id));
    const unknownKinds = (data.books || []).filter(b => scopes[b.id]?.kind === 'unknown');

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

    async function handleClassify() {
        if (!choice.provider) { chat.open({ accounts: true }); return; }
        setBusy(true);
        try {
            const retry = missingKinds.length ? [] : unknownKinds.map(b => b.id);
            await onClassify({ ...choice, web: webSearch, retry });
            toast(t('atlas.classifyReview', { action: t(data.graph ? 'wiki.updateMap' : 'wiki.buildMap') }));
        } finally { setBusy(false); }
    }

    async function handleStart(fullRebuild = false) {
        if (!choice.provider) { chat.open({ accounts: true }); return; }
        const needsClassify = !data.graph && missingKinds.some(b => !scopes[b.id] || scopes[b.id].kind === 'unknown');
        if (needsClassify) { await handleClassify(); return; }
        const list = (data.books || []).map(b => ({ id: b.id, kind: scopes[b.id]?.kind || 'unknown', ...(scopes[b.id]?.kind === 'nonfiction' && scopes[b.id]?.course ? { course: scopes[b.id].course.slice(0, 80) } : {}) }));
        setBusy(true);
        try { await onStart({ ...choice, language, contextMode, fullRebuild, scopes: list }); }
        finally { setBusy(false); }
    }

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

            <details className="atlas-settings-details" open={!data.graph || missingKinds.length > 0}>
                <summary>{t('wiki.sourcesAndKinds')}</summary>
                <p>{t('wiki.sourcesIntro1')} {t('wiki.sourcesIntro2')}</p>
                {!running && linked.length > 0 && (missingKinds.length > 0 || unknownKinds.length > 0) && (
                    <>
                        <label className="atlas-web-option">
                            <input type="checkbox" checked={webSearch} onChange={e => setWebSearch(e.target.checked)} />
                            {t('wiki.classifyWeb')}
                        </label>
                        <div className="atlas-actions">
                            <button type="button" disabled={busy} onClick={handleClassify}>
                                {t(missingKinds.length ? 'wiki.classifyKinds' : 'wiki.retryKinds')}
                            </button>
                        </div>
                    </>
                )}
                <div className="atlas-books-list">
                    {(data.books || []).map(book => {
                        const sc = scopes[book.id] || { kind: 'unknown', course: '', autoCourse: '' };
                        return (
                            <div key={book.id} className="atlas-scope">
                                <span>{book.title}</span>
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
                    })}
                </div>
            </details>

            <div className="atlas-actions">
                {running ? (
                    <button type="button" className="atlas-danger" onClick={onStop}>{t('wiki.stop')}</button>
                ) : (
                    <>
                        {linked.length > 0 && (
                            <button type="button" className="atlas-primary" disabled={busy || !data.books?.length} onClick={() => handleStart(false)}>
                                {t(data.state?.status === 'paused' ? 'wiki.resumeMap' : data.graph ? 'wiki.updateMap' : 'wiki.buildMap')}
                            </button>
                        )}
                        {data.graph && linked.length > 0 && (
                            <button type="button" disabled={busy} onClick={() => setConfirm('rebuild')}>{t('wiki.rebuildFromScratch')}</button>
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
