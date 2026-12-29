// Detail card for a selected book, concept note, wiki entry, or theme in the Library Map.
import { t } from '../../../i18n/index.js';
import { openPlace } from '../../../../../reader-core/bridge.js';
import { articleOf, byBook, endOf, explained, linksOf, placeLabel } from '../../../../../reader-core/map/links.js';
import { plain } from '../../../../../reader-core/wiki/parts.js';
import { LinkRow, wikiHref } from './LinkRow.jsx';

const openInReader = (doc, pos) => openPlace({ book: doc.id, place: { section: pos?.section ?? Math.max(0, (pos?.page || 1) - 1), char: pos?.sectionChar || 0 } });

function Evidence({ quote }) {
    return quote ? <details><summary>{t('atlas.evidence')}</summary><blockquote>{quote}</blockquote></details> : null;
}

function Actions({ doc, article, pos }) {
    return (
        <div className="atlas-wiki-actions">
            <a className="atlas-primary" href={wikiHref(doc.id, article)}>{t(article ? 'wiki.openInBookWiki' : 'atlas.openBookWiki')}</a>
            <button type="button" onClick={() => openInReader(doc, pos)}>{t('wiki.openInBook')}</button>
        </div>
    );
}

export function DetailCard({ entry, mapData, graph, fullGraph, crossJumps, onBack, onSelectNode, onJumpMap }) {
    if (!entry) return null;
    const { documents = [], wikiEntries = [] } = graph || {}, { entries } = mapData;
    const doc = entry.kind === 'wiki' ? documents.find(d => d.id === entry.wikiEntry.bookId) : documents[entry.bookIndex];
    const card = (meta, body) => (
        <article className="atlas-detail" tabIndex={-1} aria-label={entry.title}>
            <header>
                <div>
                    <h3>{entry.title}</h3>
                    <p className="atlas-card-meta">{meta.filter(Boolean).join(' · ')}</p>
                </div>
                <button type="button" onClick={onBack}>↑ {t('atlas.backToMap')}</button>
            </header>
            {body}
        </article>
    );
    const books = (title, rows) => rows.length > 0 && (
        <section>
            <h4>{title}</h4>
            {byBook(rows).map(group => (
                <div key={group.bookIndex} className="atlas-link-book">
                    <h5><button type="button" className="atlas-link-name" onClick={() => onSelectNode(entries[group.bookIndex])}>{group.doc?.title}</button></h5>
                    <ul className="atlas-links">{group.rows.map((row, i) => <LinkRow key={i} end={row.end} own={entry.kind === 'book' ? row.own : null} relation={row.relation} text={explained(row.why, fullGraph)} onOpen={onSelectNode} />)}</ul>
                </div>
            ))}
        </section>
    );

    if (entry.kind === 'theme') {
        const { theme } = entry;
        return card([t('wikiMap.theme'), t('atlas.bookCount', { count: theme.books?.length || 0 })], (
            <>
                {theme.summary && <p>{explained(theme.summary, fullGraph)}</p>}
                {books(t('wiki.crossBookFlow'), (theme.refs || []).filter(ref => documents[ref.book]).map(ref => endOf(ref, graph, mapData)).map(end => ({ end, why: end.text })))}
            </>
        ));
    }

    const { across, local } = linksOf(entry, graph, mapData);
    const jumps = crossJumps.filter(j =>
        (entry.kind === 'book' && j.inBookId === doc?.id) ||
        (entry.kind === 'note' && j.inBookId === doc?.id && j.inNote === entry.noteIndex) ||
        (entry.kind === 'wiki' && j.inWikiEntryId != null && j.inWikiEntryId === entry.wikiEntry.id)
    );
    const otherMaps = jumps.length > 0 && (
        <section>
            <h4>{t('atlas.otherMaps')}</h4>
            <ul className="atlas-links">
                {jumps.map((jump, i) => (
                    <li key={i} className="atlas-link">
                        <span className="atlas-link-place">{jump.outNoteObj ? placeLabel(null, jump.outNoteObj.pos, jump.outNoteObj.source) : ''}</span>
                        <div className="atlas-link-body">
                            <p className="atlas-link-head">
                                <strong>{[jump.outNoteObj?.title || jump.outWikiTitle, jump.outDocTitle].filter(Boolean).join(' · ')}</strong>
                                {jump.relation && <span className="atlas-relation">{jump.relation}</span>}
                            </p>
                            {jump.why && <p>{explained(jump.why, fullGraph)}</p>}
                            <button type="button" className="atlas-cross-map-btn" onClick={() => onJumpMap(jump)}>{t('wiki.crossMapJump', { map: jump.targetMap.title })}</button>
                        </div>
                    </li>
                ))}
            </ul>
        </section>
    );

    if (entry.kind === 'note' || entry.kind === 'wiki') {
        const { note, wikiEntry } = entry, own = note || wikiEntry;
        const place = placeLabel(doc, own.pos, note ? note.source : wikiEntry.page ? `P${wikiEntry.page}` : '');
        const text = plain((note ? note.text : wikiEntry.excerpt) || '');
        return card([t(note ? 'atlas.concept' : 'wikiMap.wikiEntry'), note ? note.kind : wikiEntry.category, doc?.title, place], (
            <>
                {text && <p>{text}</p>}
                <Evidence quote={own.quote} />
                {doc && <Actions doc={doc} article={note ? articleOf(doc, note, wikiEntries) : wikiEntry.title} pos={own.pos} />}
                {books(t('wiki.crossBookFlow'), across)}
                {local.length > 0 && (
                    <section>
                        <h4>{t('wiki.localConnections')}</h4>
                        <ul className="atlas-links">{local.map((row, i) => <LinkRow key={i} end={row.end} relation={row.relation} text={explained(row.why, fullGraph)} onOpen={onSelectNode} />)}</ul>
                    </section>
                )}
                {otherMaps}
            </>
        ));
    }

    if (!doc) return null;
    const wikis = entries.filter(e => e.kind === 'wiki' && (e.wikiEntry.bookIds || [e.wikiEntry.bookId]).includes(doc.id));
    const notes = (doc.notes || []).map((note, i) => ({ note, node: entries[mapData.resolveNodeId({ book: entry.bookIndex, note: i })] }));
    return card([
        t(doc.kind === 'nonfiction' ? 'atlas.nonfiction' : doc.kind === 'fiction' ? 'atlas.fiction' : 'atlas.unknownKind'),
        doc.course || doc.autoCourse,
        doc.total ? t(doc.pdf ? 'atlas.pagesRead' : 'atlas.chaptersRead', { read: doc.read || doc.total, total: doc.total }) : ''
    ], (
        <>
            <Actions doc={doc} />
            {books(t('atlas.nearby'), across)}
            {wikis.length > 0 && (
                <section>
                    <h4>{t('atlas.savedEntries')}</h4>
                    <div className="atlas-wiki-chips">{wikis.map(node => <button key={node.id} type="button" onClick={() => onSelectNode(node)}>{node.title}</button>)}</div>
                </section>
            )}
            {otherMaps}
            {notes.length > 0 ? (
                <details>
                    <summary>{t('atlas.concepts')} ({notes.length})</summary>
                    <ul className="atlas-links">
                        {notes.map(({ note, node }, i) => <LinkRow key={i} end={{ node: node?.kind === 'book' ? null : node, doc, title: note.title, place: placeLabel(doc, note.pos, note.source) }} relation={note.kind} text={plain(note.text || '')} onOpen={onSelectNode} />)}
                    </ul>
                </details>
            ) : !wikis.length && <p>{t('atlas.littleText')}</p>}
            <details>
                <summary>{t('atlas.reviewRecord')}</summary>
                <p>{doc.duplicateOf ? t('atlas.reviewOfCopy') : doc.reusedWiki ? t('atlas.reviewOfWiki') : t('atlas.charsRead', { count: doc.processed || 0 })}</p>
                {doc.unfinished > 0 && <p>{t('atlas.unfinished', { count: doc.unfinished })}</p>}
                {doc.blank?.length > 0 && <p>{t('atlas.blank', { places: doc.blank.slice(0, 12).join(', ') })}</p>}
            </details>
        </>
    ));
}
