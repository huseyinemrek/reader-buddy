// The shelf of the wiki beside the library map: the same list, each of its books leading to its wiki.
import { useEffect, useState } from 'react';
import { t } from '../../../i18n/index.js';
import { fold } from '../../../../../reader-core/fold.js';
import { shelfOf } from '../../../../../reader-core/wiki/shelf.js';
import { go } from '../../../../../reader-core/bridge.js';
import { api } from '../../../../../reader-core/ui.js';
import { Icon } from '../../layout/Icon.jsx';

const addressOf = item => `/wiki?book=${encodeURIComponent(item.books[0].id)}`;

export function MapShelf() {
    const [shelf, setShelf] = useState([]), [filter, setFilter] = useState('');
    useEffect(() => {
        const leaving = new AbortController(), { signal } = leaving;
        Promise.all([api('/books', { signal }), api('/wikis', { signal })]).then(([books, { wikis }]) => setShelf(shelfOf(books, wikis)), () => { /* The map says itself that the server does not answer. */ });
        return () => leaving.abort();
    }, []);
    const items = shelf.filter(({ title, books }) => fold(`${title} ${books.map(book => book.title).join(' ')}`).includes(fold(filter)));
    return (
        <>
            <aside id="wiki-shelf">
                <a id="wiki-library" href="/wiki?library" aria-current="page"><Icon name="network" />{t('wiki.libraryMap')}</a>
                <h2>{t('wiki.myBooks')}</h2>
                <input type="search" id="wiki-filter" placeholder={t('wiki.filterBooks')} aria-label={t('wiki.filterBooksLabel')} value={filter} onChange={event => setFilter(event.target.value)} />
                <div id="wiki-books">
                    {items.map(item => (
                        <button key={item.id} type="button" onClick={() => go(addressOf(item))}>
                            {item.books[0].cover ? <img src={item.books[0].cover} alt="" loading="lazy" /> : <span className="wiki-no-cover"><Icon name="book" /></span>}
                            <span>{item.title}{item.count > 0 && <small>{item.series ? t('wikiView.sharedBy', { count: item.books.length }) : t('wikiView.savedCount', { count: item.count })}</small>}</span>
                        </button>
                    ))}
                    {!items.length && <p className="wiki-empty-filter">{t('wikiView.noBook')}</p>}
                </div>
            </aside>
            <label id="wiki-mobile-label" className="map-narrow">{t('wiki.selectBook')}
                <select id="wiki-mobile-book" value="" onChange={event => go(event.target.value)}>
                    <option value="">{t('wiki.libraryMap')}</option>
                    {shelf.map(item => <option key={item.id} value={addressOf(item)}>{item.title}</option>)}
                </select>
            </label>
        </>
    );
}
