// What stands on the shelf of the wiki.
import { groupSeries } from '../order.js';

/** Series of which two volumes have a wiki as one, every other book by itself: [{ id, title, series, books, count }], `count` the wikis that are kept. */
export function shelfOf(books, wikis) {
    const has = ({ id }) => wikis.some(({ book, current }) => current && book === id), count = own => wikis.filter(({ book }) => own.some(({ id }) => id === book)).length;
    return groupSeries(books).flatMap(({ name, books: own }) => name && own.filter(has).length > 1
        ? [{ id: own[0].id, title: name, series: name, books: own, count: count(own) }] : own.map(book => ({ id: book.id, title: book.title, books: [book], count: count([book]) })));
}
