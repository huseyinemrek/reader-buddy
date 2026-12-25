// Detail card for a selected book, concept note, wiki entry, or theme in the Library Map.
import { t } from '../../../i18n/index.js';
import { openPlace } from '../../../../../reader-core/bridge.js';

const placeLabel = (doc, pos, source) => {
    if (pos?.pdf && pos.page) return t('vault.pageShort', { page: pos.page });
    if (Number.isInteger(pos?.section)) return doc?.pdf ? t('vault.pageShort', { page: pos.section + 1 }) : t('vault.chapterLabel', { chapter: pos.section + 1 });
    return source || '';
};

/** Replaces internal references like B3N5 using the full (unsliced) document array so context maps never break wording. */
export function formatExplanation(text, fullGraph) {
    if (!text) return '';
    const docs = fullGraph?.documents || [];
    return String(text).replace(/\bB(\d+)([NW])(\d+)\b/gu, (whole, bi, kind, ni) => {
        const doc = docs[Number(bi)];
        if (!doc) return whole;
        if (kind === 'N') {
            const note = doc.notes?.[Number(ni)];
            return note?.title ? `“${note.title}”` : whole;
        }
        const wiki = (fullGraph?.wikiEntries || []).find(w => w.bookId === doc.id && w.articleIndex === Number(ni));
        return wiki?.title ? `“${wiki.title}”` : whole;
    });
}

function FlowStep({ doc, note, pos, source, relation, why, fullGraph, onOpenBook, wikiHref }) {
    const label = placeLabel(doc, pos, source);
    return (
        <div className="atlas-flow-step">
            <div className="atlas-flow-head">
                <button type="button" className="atlas-flow-book" onClick={() => onOpenBook?.()}>{doc?.title}</button>
                {label && <span className="atlas-flow-place">{label}</span>}
                {relation && <span className="atlas-relation">{relation}</span>}
            </div>
            {note?.title && <strong>{note.title}</strong>}
            {why && <p className="atlas-flow-text">{formatExplanation(why, fullGraph)}</p>}
            {wikiHref && <a className="atlas-flow-wiki" href={wikiHref}>{t('atlas.openBookWiki')}</a>}
        </div>
    );
}

export function DetailCard({ entry, mapData, graph, fullGraph, crossJumps, onBack, onSelectNode, onJumpMap }) {
    if (!entry) return null;
    const docs = graph?.documents || [];
    const { entries, edgeMeta } = mapData;
    const wikiHref = (bookId, title) => `/wiki?book=${encodeURIComponent(bookId)}${title ? `&title=${encodeURIComponent(title)}` : ''}`;
    const openInReader = (doc, pos) => openPlace({ book: doc.id, place: { section: pos?.section ?? Math.max(0, (pos?.page || 1) - 1), char: pos?.sectionChar || 0 } });

    const crossLinks = [...entry.links].map(([id, type]) => ({ other: entries[id], type, meta: edgeMeta.get(entry.id < id ? `${entry.id}:${id}` : `${id}:${entry.id}`) })).filter(x => x.other);

    const matchingJumps = crossJumps.filter(j =>
        (entry.kind === 'book' && j.inBookId === docs[entry.bookIndex]?.id) ||
        (entry.kind === 'note' && j.inBookId === entry.doc?.id && j.inNote === entry.noteIndex) ||
        (entry.kind === 'wiki' && j.inWikiEntryId != null && j.inWikiEntryId === entry.wikiEntry?.id)
    );

    if (entry.kind === 'theme') {
        const theme = entry.theme;
        return (
            <article className="atlas-detail" aria-label={entry.title}>
                <header>
                    <div>
                        <h3>{entry.title}</h3>
                        <p className="atlas-card-meta">{t('wikiMap.theme')} · {t('atlas.bookCount', { count: theme.books?.length || 0 })}</p>
                    </div>
                    <button type="button" onClick={onBack}>↑ {t('atlas.backToMap')}</button>
                </header>
                {theme.summary && <p>{theme.summary}</p>}
                {theme.refs?.length > 0 && (
                    <section>
                        <h4>{t('wiki.crossBookFlow')}</h4>
                        <div className="atlas-flow">
                            {theme.refs.map((ref, idx) => {
                                const doc = docs[ref.book];
                                const note = ref.note != null ? doc?.notes?.[ref.note] : null;
                                return doc ? <FlowStep key={idx} doc={doc} note={note} pos={note?.pos || ref.pos} source={note?.source} fullGraph={fullGraph} onOpenBook={() => onSelectNode(entries[ref.book])} wikiHref={wikiHref(doc.id, ref.wikiTitle || note?.title)} /> : null;
                            })}
                        </div>
                    </section>
                )}
            </article>
        );
    }

    if (entry.kind === 'note' || entry.kind === 'wiki') {
        const doc = entry.kind === 'note' ? entry.doc : docs.find(d => d.id === entry.wikiEntry?.bookId);
        const pos = entry.kind === 'note' ? entry.note?.pos : entry.wikiEntry?.pos;
        const source = entry.kind === 'note' ? entry.note?.source : (entry.wikiEntry?.page ? `P${entry.wikiEntry.page}` : '');
        const text = entry.kind === 'note' ? entry.note?.text : entry.wikiEntry?.excerpt;
        const quote = entry.kind === 'note' ? entry.note?.quote : entry.wikiEntry?.quote;
        const locals = crossLinks.filter(x => x.type === 'local');
        const across = crossLinks.filter(x => x.type !== 'local' && x.other.kind !== 'theme' && !(x.other.kind === 'book' && doc && docs[x.other.bookIndex]?.id === doc.id));

        return (
            <article className="atlas-detail" aria-label={entry.title}>
                <header>
                    <div>
                        <h3>{entry.title}</h3>
                        <p className="atlas-card-meta">
                            {t(entry.kind === 'wiki' ? 'wikiMap.wikiEntry' : 'atlas.concept')}
                            {doc ? ` · ${doc.title}` : ''}
                            {placeLabel(doc, pos, source) ? ` · ${placeLabel(doc, pos, source)}` : ''}
                        </p>
                    </div>
                    <button type="button" onClick={onBack}>↑ {t('atlas.backToMap')}</button>
                </header>
                {text && <p>{text}</p>}
                {quote && (
                    <details>
                        <summary>{t('atlas.evidence')}</summary>
                        <blockquote>{quote}</blockquote>
                    </details>
                )}
                <div className="atlas-wiki-actions">
                    {doc && <a className="atlas-primary" href={wikiHref(doc.id, entry.title)}>{t('wiki.openInBookWiki')}</a>}
                    {doc && <button type="button" onClick={() => openInReader(doc, pos)}>{t('wiki.openInBook')}</button>}
                </div>
                {across.length > 0 && (
                    <section>
                        <h4>{t('wiki.crossBookFlow')}</h4>
                        <div className="atlas-flow">
                            {across.slice(0, 18).map(({ other, type, meta }) => (
                                <FlowStep
                                    key={other.id}
                                    doc={other.kind === 'book' ? docs[other.bookIndex] : (other.doc || docs.find(d => d.id === other.wikiEntry?.bookId))}
                                    note={other.kind !== 'book' ? { title: other.title } : null}
                                    relation={type === 'shared' ? t('atlas.sharedConcept') : meta?.relation}
                                    why={type === 'shared' ? t('atlas.sharedConceptText') : meta?.why}
                                    fullGraph={fullGraph}
                                    onOpenBook={() => onSelectNode(other)}
                                />
                            ))}
                        </div>
                    </section>
                )}
                {locals.length > 0 && (
                    <section>
                        <h4>{t('wiki.localConnections')}</h4>
                        <div className="atlas-wiki-chips">
                            {locals.map(({ other, meta }) => (
                                <button key={other.id} type="button" onClick={() => onSelectNode(other)}>
                                    {other.title}{meta?.relation ? ` · ${meta.relation}` : ''}
                                </button>
                            ))}
                        </div>
                    </section>
                )}
                {matchingJumps.length > 0 && (
                    <section>
                        <h4>{t('atlas.otherMaps')}</h4>
                        <div className="atlas-wiki-chips">
                            {matchingJumps.slice(0, 8).map((j, i) => (
                                <button key={i} type="button" className="atlas-cross-map-btn" onClick={() => onJumpMap(j)}>
                                    {t('wiki.crossMapJump', { map: j.targetMap.title })}
                                </button>
                            ))}
                        </div>
                    </section>
                )}
            </article>
        );
    }

    const doc = docs[entry.bookIndex];
    if (!doc) return null;
    const docWikis = (graph.wikiEntries || []).filter(w => w.bookId === doc.id);
    const notes = doc.notes || [];
    const nearBooks = crossLinks.filter(x => x.other.kind === 'book');

    return (
        <article className="atlas-detail" aria-label={doc.title}>
            <header>
                <div>
                    <h3>{doc.title}</h3>
                    <p className="atlas-card-meta">
                        {t(doc.kind === 'nonfiction' ? 'atlas.nonfiction' : doc.kind === 'fiction' ? 'atlas.fiction' : 'atlas.unknownKind')}
                        {doc.course || doc.autoCourse ? ` · ${doc.course || doc.autoCourse}` : ''}
                        {doc.total ? ` · ${t(doc.pdf ? 'atlas.pagesRead' : 'atlas.chaptersRead', { read: doc.read || doc.total, total: doc.total })}` : ''}
                    </p>
                </div>
                <button type="button" onClick={onBack}>↑ {t('atlas.backToMap')}</button>
            </header>
            <div className="atlas-wiki-actions">
                <a className="atlas-primary" href={wikiHref(doc.id)}>{t('atlas.openBookWiki')}</a>
                <button type="button" onClick={() => openInReader(doc, null)}>{t('wiki.openInBook')}</button>
            </div>
            <details>
                <summary>{t('atlas.reviewRecord')}</summary>
                {doc.duplicateOf
                    ? <p>{t('atlas.reviewOfCopy')}</p>
                    : doc.reusedWiki
                        ? <p>{t('atlas.reviewOfWiki')}</p>
                        : <p>{t('atlas.charsRead', { count: doc.processed || 0 })}</p>}
                {doc.unfinished > 0 && <p>{t('atlas.unfinished', { count: doc.unfinished })}</p>}
                {doc.blank?.length > 0 && <p>{t('atlas.blank', { places: doc.blank.slice(0, 12).join(', ') })}</p>}
            </details>
            {docWikis.length > 0 && (
                <section>
                    <h4>{t('atlas.savedEntries')}</h4>
                    <div className="atlas-wiki-chips">
                        {docWikis.slice(0, 30).map(w => (
                            <button key={w.id} type="button" onClick={() => { const hit = entries.find(e => e.kind === 'wiki' && e.wikiEntry?.id === w.id); if (hit) onSelectNode(hit); }}>
                                {w.title}
                            </button>
                        ))}
                    </div>
                </section>
            )}
            {nearBooks.length > 0 && (
                <section>
                    <h4>{t('atlas.nearby')}</h4>
                    <div className="atlas-wiki-chips">
                        {nearBooks.map(({ other }) => (
                            <button key={other.id} type="button" onClick={() => onSelectNode(other)}>{other.title}</button>
                        ))}
                    </div>
                </section>
            )}
            {matchingJumps.length > 0 && (
                <div className="atlas-wiki-chips">
                    {matchingJumps.slice(0, 8).map((j, i) => (
                        <button key={i} type="button" className="atlas-cross-map-btn" onClick={() => onJumpMap(j)}>
                            {t('wiki.crossMapJump', { map: j.targetMap.title })}
                        </button>
                    ))}
                </div>
            )}
            {notes.length > 0 ? (
                <details>
                    <summary>{t('atlas.concepts')} ({notes.length})</summary>
                    {notes.slice(0, 60).map((note, idx) => (
                        <div key={note.id || idx} className="atlas-note-item">
                            <h5>{note.title}</h5>
                            <p>{note.text}</p>
                            <button type="button" onClick={() => { const hit = entries.find(e => e.kind === 'note' && e.bookIndex === entry.bookIndex && e.noteIndex === idx); if (hit) onSelectNode(hit); }}>
                                {t('atlas.pickConcept')}
                            </button>
                        </div>
                    ))}
                </details>
            ) : !docWikis.length && (
                <p>{t('atlas.littleText')}</p>
            )}
        </article>
    );
}
