// One entry of a wiki on the screen: its page, the drawing and the button to talk that stand in it, and what it is tied to.
import { h, icon } from '../ui.js';
import { t } from '../../frontend/src/i18n/index.js';
import { openPlace } from '../bridge.js';
import { drawBody } from './body.js';
import { readerOf, tiesOf } from './volumes.js';
import { subjectKey } from './names.js';

const LANGUAGES = { Türkçe: 'tr', English: 'en', Deutsch: 'de', Français: 'fr', Español: 'es', Italiano: 'it', Português: 'pt', Русский: 'ru', العربية: 'ar' };

/** Text with its links to other entries, `linked` being those it leads to already. Built once for all entries that are open. */
export function linker(open, go) {
    const titles = new Map(open.map(({ key, title }) => [key, title])), names = open.map(({ title }) => title).filter(title => title.length > 2).sort((a, b) => b.length - a.length).map(title => title.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&'));
    const MARKS = new RegExp(`\\[\\[([^\\]|]+)(?:\\|([^\\]]+))?\\]\\]${names.length ? `|(?<![\\p{L}\\p{N}])(${names.join('|')})(?![\\p{L}\\p{N}])` : ''}`, 'gu');
    return (text, linked) => {
        const parts = [];
        let from = 0;
        for (const match of text.matchAll(MARKS)) {
            const [whole, target, label, name] = match, key = subjectKey(target || name);
            parts.push(text.slice(from, match.index));
            from = match.index + whole.length;
            if (titles.has(key) && !linked.has(key)) { linked.add(key); parts.push(h('a', { class: 'link', href: `#${encodeURIComponent(key)}`, onclick: event => { event.preventDefault(); event.stopPropagation(); go(key); } }, label || target || name)); }
            else parts.push(label || target || name);
        }
        return [...parts, text.slice(from)].filter(part => part !== '');
    };
}
/** Where a passage stands, in few words. */
const placeOf = (wiki, { section }) => wiki.format === 'pdf' ? t('wikiPage.page', { n: section + 1 }) : wiki.sections[section]?.slice(0, 40) || t('wikiView.chapter', { n: section + 1 });
const bookLink = (wiki, { section, quote }) => h('a', { href: `/book/${wiki.book}`, class: 'link', onclick: event => { if (event.ctrlKey || event.metaKey) return; event.preventDefault(); event.stopPropagation(); openPlace({ book: wiki.book, section, quote: quote.replace(/^…|…$/gu, '') }); } }, t('wikiPage.openInBook'));

/** The body of a page; behind each piece stands from where it is, and a press on that shows the words of the book. */
function bodyOf(page, isRead, key, view, slots) {
    const source = numbers => {
        const found = page.sources.filter(({ number, book }) => numbers.includes(number) && view.wikiOf(book)), places = [...new Set(found.map(one => `${view.series ? `${t('wikiPage.volumeMark', { n: view.numberOf(view.wikiOf(one.book)) })} · ` : ''}${placeOf(view.wikiOf(one.book), one)}`))];
        return found.length ? {
            mark: h('button', { type: 'button', class: 'source', 'aria-expanded': 'false', 'aria-label': t('wikiPage.sourceLabel', { place: places.join(', ') }) }, `${places.slice(0, 3).join(', ')}${places.length > 3 ? '…' : ''}`),
            evidence: h('div', { class: 'evidence' }, found.map(one => h('div', {}, h('q', {}, one.quote), ' ', bookLink(view.wikiOf(one.book), one))))
        } : null;
    };
    return h('div', { class: 'wiki-text' }, drawBody(page.body, { isRead, source, slots, link: (text, linked) => view.link(text, linked.add(key)) }));
}

/** `view`: { link(text, linked), series, wikiOf(book), numberOf(wiki), bar(entry), draw(volume), removePicture(volume), talk(volume), showMap(key), drawing(volume) }. */
export function drawEntry(entry, view) {
    const { volumes, title, key, page } = entry, home = volumes.findLast(({ picture }) => picture) || volumes.at(-1), ties = tiesOf(entry);
    function picture() {
        const { wiki, article, picture: created } = home, state = view.drawing(home);
        if (state) return h('figure', { class: 'wiki-picture is-busy' }, icon('image'), h('p', {}, state), h('small', {}, t('wikiPage.drawingHint')));
        if (!created) return h('div', { class: 'wiki-picture is-empty' }, h('button', { type: 'button', class: 'wiki-draw', onclick: () => view.draw(home) }, icon('image'), t('wikiPage.addPicture')));
        return h('figure', { class: 'wiki-picture' }, h('img', { src: `/api/books/${wiki.book}/wiki/pictures/${encodeURIComponent(article)}?v=${created}`, alt: title, loading: 'lazy' }), h('figcaption', {}, t('wikiPage.pictureCaption'), h('div', { class: 'wiki-picture-actions' },
            h('button', { type: 'button', onclick: () => view.draw(home) }, t('wikiPage.redraw')), h('button', { type: 'button', onclick: () => view.removePicture(home) }, t('wikiPage.removePicture')))));
    }
    const talk = entry.character && home.wiki.kind === 'fiction' && h('button', { type: 'button', class: 'wiki-talk', 'aria-label': t('wikiPage.talkTo', { name: title }), onclick: () => view.talk(home) }, icon('chat'), t('wikiPage.talk'));
    return h('article', { id: 'wiki-article', tabindex: '-1', lang: LANGUAGES[home.wiki.language] },
        h('header', {}, h('h3', {}, title), page.type && h('p', { class: 'wiki-type' }, page.type)), view.bar(entry),
        bodyOf(page, entry.isRead, key, view, { picture: picture(), talk }),
        ties.length > 0 && h('section', { class: 'wiki-ties' }, h('h4', {}, t('wikiPage.ties')), h('ul', {}, ties.map(({ relation, to }) => h('li', {}, h('span', {}, relation), ...view.link(`[[${to}]]`, new Set())))),
            h('button', { type: 'button', class: 'wiki-on-map', onclick: () => view.showMap(key) }, icon('network'), t('wikiPage.showOnMap'))));
}

/** The page of a book itself. `limit`: how far the book may be shown. */
export function drawBook(wiki, limit, view) {
    const { own: page } = wiki, facts = [[t('wikiView.author'), page?.author], [t('wikiView.firstPublished'), page?.year]].filter(([, value]) => value);
    return h('article', { id: 'wiki-article', tabindex: '-1', lang: LANGUAGES[wiki.language] },
        h('header', {}, h('h3', {}, wiki.title), view.series && h('p', { class: 'wiki-type' }, t('wikiView.bookOfSeries', { series: view.series, n: view.numberOf(wiki) }))), view.bookBar(wiki),
        facts.length > 0 && h('dl', { class: 'wiki-imprint' }, facts.map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, value)))),
        page && limit > 0 ? bodyOf(page, readerOf(page, new Map([[wiki.book, limit]])), null, view, {}) : h('p', { class: 'wiki-empty-filter' }, t(page ? 'wikiView.bookLater' : 'wikiView.bookNotWritten')));
}
