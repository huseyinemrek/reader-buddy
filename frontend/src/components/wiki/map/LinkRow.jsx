// One tie of the Library Map in words: where it stands, what it leads to, the relation, and why.
import { t } from '../../../i18n/index.js';

export const wikiHref = (bookId, title) => `/wiki?book=${encodeURIComponent(bookId)}${title ? `&title=${encodeURIComponent(title)}` : ''}`;

export function LinkRow({ end, own, relation, text, wiki = true, onOpen }) {
    const name = ({ node, title, doc }) => <button type="button" className="atlas-link-name" onClick={() => onOpen(node)} disabled={!node}>{title || doc?.title}</button>;
    return (
        <li className="atlas-link">
            <span className="atlas-link-place">{(own || end).place}</span>
            <div className="atlas-link-body">
                <p className="atlas-link-head">
                    {own && <>{name(own)}<span aria-hidden="true"> → </span></>}
                    {name(end)}
                    {own && end.place && <span className="atlas-link-far">{end.place}</span>}
                    {relation && <span className="atlas-relation">{relation}</span>}
                </p>
                {text && <p>{text}</p>}
                {wiki && end.article && <a href={wikiHref(end.doc.id, end.article)}>{t('wiki.openInBookWiki')}</a>}
            </div>
        </li>
    );
}
