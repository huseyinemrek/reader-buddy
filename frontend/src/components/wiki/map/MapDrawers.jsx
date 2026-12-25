// Utility drawers (saved versions, audit, vault search/export), full topic index, and sandboxed experimental visual panel.
import { useEffect, useRef, useState } from 'react';
import { locale, t } from '../../../i18n/index.js';
import { api } from '../../../services/api.js';
import { toast } from '../../../../../reader-core/ui.js';

export function TopicIndex({ graph }) {
    const groups = graph?.topicIndex || [];
    if (!groups.length) return null;
    const docs = new Map((graph.documents || []).map(d => [d.id, d.title]));
    return (
        <section className="wiki-topic-index" aria-label={t('wiki.topicIndex')}>
            <h3>{t('wiki.topicIndex')}</h3>
            {groups.map((grp, i) => (
                <details key={`${grp.title}-${i}`} className={`wiki-topic-group${grp.isGeneral ? ' is-general' : ''}`} open={!grp.isGeneral && i === 0}>
                    <summary>
                        <span>{grp.title}</span>
                        <small>{t('atlas.headingCount', { count: grp.items.length })}</small>
                    </summary>
                    {grp.isGeneral ? (
                        <ul className="wiki-topic-items">
                            {grp.items.map((it, idx) => (
                                <li key={idx}>
                                    {it.wikiRef ? <a className="wiki-topic-link" href={`/wiki?book=${encodeURIComponent(it.wikiRef.bookId)}&title=${encodeURIComponent(it.wikiRef.articleTitle)}`}>{it.title}</a> : it.title}
                                    {grp.books.length > 1 && <span className="wiki-topic-book">{docs.get(it.bookId)}</span>}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <ol className="wiki-topic-items">
                            {grp.items.map((it, idx) => (
                                <li key={idx}>
                                    {it.wikiRef ? <a className="wiki-topic-link" href={`/wiki?book=${encodeURIComponent(it.wikiRef.bookId)}&title=${encodeURIComponent(it.wikiRef.articleTitle)}`}>{it.title}</a> : it.title}
                                    {grp.books.length > 1 && <span className="wiki-topic-book">{docs.get(it.bookId)}</span>}
                                </li>
                            ))}
                        </ol>
                    )}
                </details>
            ))}
        </section>
    );
}

export function VisualPanel({ graph, activeMap, accounts, writer, cutoffs }) {
    const [busy, setBusy] = useState(false);
    const [visual, setVisual] = useState(null);
    const [status, setStatus] = useState('');
    const abortRef = useRef(null);

    useEffect(() => {
        setVisual(null);
        setStatus('');
    }, [activeMap?.id, graph?.created]);

    useEffect(() => {
        const onMessage = event => {
            if (event.data?.type === 'reader-visual-error') {
                setStatus(t('atlas.visualScriptError', { message: String(event.data.message || '').slice(0, 180) }));
            }
        };
        addEventListener('message', onMessage);
        return () => { removeEventListener('message', onMessage); abortRef.current?.abort(); };
    }, []);

    if (!graph?.documents?.length) return null;
    const linked = accounts.filter(a => a.linked && a.models?.length);

    async function generate() {
        const pick = writer && linked.some(a => a.id === writer.provider) ? writer : linked[0] && { provider: linked[0].id, model: linked[0].models[0].id, level: linked[0].models[0].levels?.[0] || '' };
        if (!pick) { toast(t('wiki.remarkNoAccount')); return; }
        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        setBusy(true);
        setStatus(t('atlas.visualWorking'));
        try {
            const bookIds = activeMap ? activeMap.bookIndices.map(i => graph.documents[i]?.id).filter(Boolean) : graph.documents.map(d => d.id);
            const res = await api('/map/visual', { method: 'POST', body: { ...pick, bookIds, cutoffs, language: graph.language }, signal: ctrl.signal });
            if (!ctrl.signal.aborted) { setVisual(res); setStatus(''); }
        } catch (err) {
            if (!ctrl.signal.aborted) setStatus(err.message || t('atlas.visualFailed'));
        } finally {
            if (abortRef.current === ctrl) setBusy(false);
        }
    }

    return (
        <section className="wiki-visual-panel">
            <div className="wiki-visual-bar">
                <div className="wiki-visual-meta">
                    <strong>{t('wiki.visualTitle')}</strong>
                    <span className="wiki-visual-hint">{t('wiki.visualHint')}</span>
                </div>
                <div className="wiki-visual-actions">
                    {status && <span className="wiki-visual-status" role="status">{status}</span>}
                    {visual && <button type="button" onClick={() => { setVisual(null); setStatus(''); }}>{t('chat.clearAll')}</button>}
                    {busy
                        ? <button type="button" onClick={() => { abortRef.current?.abort(); setBusy(false); setStatus(''); }}>{t('wiki.stop')}</button>
                        : <button type="button" className="atlas-primary" disabled={!linked.length} onClick={generate}>{t(visual ? 'wiki.visualRegenerate' : 'wiki.visualGenerate')}</button>}
                </div>
            </div>
            {visual && (
                <div className="wiki-visual-wrap">
                    <div className="wiki-visual-caption">{visual.title}</div>
                    <iframe className="wiki-visual-frame" title={t('wiki.visualFrameTitle')} sandbox="allow-scripts" srcDoc={visual.html} />
                </div>
            )}
        </section>
    );
}

export function MapDrawers({ graph, versions, activeVersionId, vault, onOpenVersion, onDeleteVersion, onSelectBook, onSetHybrid, onSearchVault }) {
    const [confirmDeleteId, setConfirmDeleteId] = useState(null);
    const [query, setQuery] = useState('');
    const [hits, setHits] = useState(null);
    const [searching, setSearching] = useState(false);
    const searchAbort = useRef(null);

    useEffect(() => () => searchAbort.current?.abort(), []);

    const fmtDate = ts => ts ? new Date(ts).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const docs = graph?.documents || [];
    const readCount = docs.filter(d => !d.duplicateOf && d.read > 0).length;
    const conceptCount = docs.reduce((s, d) => s + (d.duplicateOf ? 0 : (d.notes || []).length), 0);
    const wikiCount = (graph?.wikiEntries || []).length;
    const titleOnlyCount = docs.filter(d => !d.duplicateOf && !d.read && !(d.notes || []).length).length;

    async function handleSearch(event) {
        event.preventDefault();
        if (!query.trim()) return;
        searchAbort.current?.abort();
        const ctrl = new AbortController();
        searchAbort.current = ctrl;
        setSearching(true); setHits(null);
        try {
            const res = await onSearchVault(query.trim(), ctrl.signal);
            if (!ctrl.signal.aborted) setHits(res);
        } catch (err) {
            if (!ctrl.signal.aborted) toast(err.message);
        } finally {
            if (searchAbort.current === ctrl) setSearching(false);
        }
    }

    return (
        <div className="atlas-utility-bar">
            {versions.length > 0 && (
                <details>
                    <summary>{t('wiki.savedMaps')} ({versions.length})</summary>
                    <div className="atlas-versions-list">
                        {versions.map(v => (
                            <div key={v.id} className="atlas-version-row">
                                <button type="button" aria-pressed={String(activeVersionId ? v.id === activeVersionId : v.isCurrent)} onClick={() => onOpenVersion(v)}>
                                    <div>
                                        <strong>{fmtDate(v.created)}</strong>
                                        <small>{[t('atlas.bookCount', { count: v.bookCount }), t('atlas.conceptCount', { count: v.conceptCount }), t('atlas.linkCount', { count: v.linkCount }), v.model, v.language].filter(Boolean).join(' · ')}</small>
                                    </div>
                                    <span>{t(activeVersionId === v.id ? 'atlas.opened' : v.isCurrent ? 'atlas.current' : 'atlas.earlier')}</span>
                                </button>
                                {confirmDeleteId === v.id ? (
                                    <>
                                        <button type="button" onClick={() => setConfirmDeleteId(null)}>{t('common.cancel')}</button>
                                        <button type="button" className="atlas-danger" onClick={() => { setConfirmDeleteId(null); onDeleteVersion(v.id); }}>{t('common.delete')}</button>
                                    </>
                                ) : (
                                    <button type="button" className="atlas-danger" onClick={() => setConfirmDeleteId(v.id)}>{t('common.delete')}</button>
                                )}
                            </div>
                        ))}
                    </div>
                </details>
            )}

            {docs.length > 0 && (
                <details>
                    <summary>{t('atlas.audit')}</summary>
                    <p className="atlas-info">
                        {[t('atlas.textCount', { count: readCount }), t('atlas.conceptCount', { count: conceptCount }), t('atlas.wikiEntryCount', { count: wikiCount }), titleOnlyCount && t('atlas.titleOnlyCount', { count: titleOnlyCount })].filter(Boolean).join(' · ')}
                    </p>
                    <div className="atlas-audit-list">
                        {docs.map((doc, idx) => (
                            <button key={doc.id} type="button" onClick={() => onSelectBook(idx)}>
                                <span>{doc.title}</span>
                                <small>{doc.duplicateOf ? t('atlas.samePdf') : doc.reusedWiki ? t('atlas.usedWiki') : doc.read && doc.total ? t(doc.pdf ? 'atlas.pagesRead' : 'atlas.chaptersRead', { read: doc.read, total: doc.total }) : doc.notes?.length ? t('atlas.conceptCount', { count: doc.notes.length }) : t('atlas.titleOnlyText')}</small>
                            </button>
                        ))}
                    </div>
                </details>
            )}

            {vault && (
                <details>
                    <summary>{t('wiki.searchSettings')}</summary>
                    <label className="atlas-web-option">
                        <input type="checkbox" checked={Boolean(vault.hybridEnabled)} disabled={!vault.qmdAvailable} onChange={e => onSetHybrid(e.target.checked).catch(err => toast(err.message))} />
                        <span>{t('wiki.hybridSearch')}{!vault.qmdAvailable ? ` — ${t('atlas.noQmd')}` : ''}</span>
                    </label>
                    <form className="atlas-search-form" onSubmit={handleSearch}>
                        <input type="search" value={query} placeholder={t('wiki.tryNoteSearch')} aria-label={t('wiki.tryNoteSearch')} onChange={e => setQuery(e.target.value)} />
                        <button type="submit" className="atlas-primary" disabled={searching}>{t('common.search')}</button>
                    </form>
                    {searching && <p className="atlas-info">{t(vault.hybridEnabled ? 'atlas.searchingQmd' : 'atlas.searching')}</p>}
                    {hits && (
                        <div className="atlas-hits">
                            <div>
                                <strong>{hits.engine} · {t('atlas.resultCount', { count: hits.results.length })} · {hits.ms} ms</strong>
                                <ol>
                                    {hits.results.map(r => (
                                        <li key={r.path}>
                                            <strong>{r.title}</strong>
                                            <small>{r.snippet}</small>
                                        </li>
                                    ))}
                                </ol>
                            </div>
                        </div>
                    )}
                </details>
            )}

            {vault?.exists && (
                <div className="atlas-vault">
                    <span>{t('atlas.vault', { books: t('atlas.bookCount', { count: vault.books || 0 }), wikis: vault.wikis || 0 })}</span>
                    <a className="atlas-vault-export" href="/api/vault.zip" download="reader-obsidian-vault.zip">{t('wiki.exportVault')}</a>
                </div>
            )}
        </div>
    );
}
