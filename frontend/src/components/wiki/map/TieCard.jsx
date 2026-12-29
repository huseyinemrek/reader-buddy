// What a tie of the Library Map means, beside its line: why, its two ends, and the other ties of the same two books.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../i18n/index.js';
import { endOf, explained, othersBetween } from '../../../../../reader-core/map/links.js';
import { LinkRow } from './LinkRow.jsx';

export function TieCard({ link: first, style, graph, fullGraph, mapData, onClose, onSelect }) {
    const cardRef = useRef(null);
    const [link, setLink] = useState(first);
    const others = othersBetween(link, graph);
    const ends = ({ from, to }) => [from, to].map(side => endOf(side, graph, mapData));

    useEffect(() => {
        cardRef.current.scrollTop = 0;
        cardRef.current.focus({ preventScroll: true });
    }, [link]);

    return (
        <section ref={cardRef} className="wiki-tie-card" style={style} tabIndex={-1} aria-label={t('wikiMap.tie')}>
            <button type="button" className="wiki-tie-close" aria-label={t('common.close')} onClick={onClose}>×</button>
            <h4>{link.relation || t('wikiMap.tie')}</h4>
            {link.why && <p className="wiki-tie-why">{explained(link.why, fullGraph)}</p>}
            <ul className="atlas-links">
                {ends(link).map((end, i) => <LinkRow key={i} end={{ ...end, place: [end.title && end.doc?.title, end.place].filter(Boolean).join(' · ') }} wiki={false} onOpen={onSelect} />)}
            </ul>
            {others.length > 0 && (
                <details onToggle={event => { if (event.currentTarget.open) cardRef.current.scrollTop = event.currentTarget.offsetTop - 12; }}>
                    <summary>{t('wikiMap.moreTies', { count: others.length })}</summary>
                    {others.map((other, i) => (
                        <button key={i} type="button" className="wiki-tie-other" onClick={() => setLink(other)}>
                            {other.relation || t('wikiMap.tie')}
                            <small>{ends(other).map(({ title, doc }) => title || doc?.title).join(' → ')}</small>
                        </button>
                    ))}
                </details>
            )}
        </section>
    );
}
