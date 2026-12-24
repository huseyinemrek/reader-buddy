// One entry of a wiki on the screen: its long page or its short notes, the box with its facts and picture, and what it is tied to.
import { h, icon } from '../ui.js';
import { t } from '../../frontend/src/i18n/index.js';
import { openPlace } from '../bridge.js';
import { tiesOf } from './volumes.js';
import { subjectKey } from './names.js';

const CONTENTS_FROM = 4, LANGUAGES = { Türkçe: 'tr', English: 'en', Deutsch: 'de', Français: 'fr', Español: 'es', Italiano: 'it', Português: 'pt', Русский: 'ru', العربية: 'ar' };
const ABOUT = { look: 'wikiPage.look', personality: 'wikiPage.personality', story: 'wikiPage.story', other: 'wikiPage.details' };

/** Where a source stands, in few words. */
export const placeOf = (wiki, { section }) => wiki.format === 'pdf' ? t('wikiPage.page', { n: section + 1 }) : wiki.sections[section]?.slice(0, 40) || t('wikiView.chapter', { n: section + 1 });

/** Text with its links to other entries, `code` and listings. Built once for all entries that are open. */
export function linker(open, alias, go) {
    const titles = new Map(open.map(({ key, title }) => [key, title])), names = open.map(({ title }) => title).filter(title => title.length > 2).sort((a, b) => b.length - a.length).map(title => title.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&'));
    const MARKS = new RegExp(`\`\`\`\\w*\\n([\\s\\S]*?)\\n?\`\`\`|\`([^\`]+)\`|\\[\\[([^\\]|]+)(?:\\|([^\\]]+))?\\]\\]${names.length ? `|(?<![\\p{L}\\p{N}])(${names.join('|')})(?![\\p{L}\\p{N}])` : ''}`, 'gu');
    return (text, own) => {
        const parts = [], linked = new Set([own]);
        let from = 0;
        for (const match of text.matchAll(MARKS)) {
            const [whole, listing, code, target, label, name] = match, key = alias.get(subjectKey(target || name)) || subjectKey(target || name || '');
            parts.push(text.slice(from, match.index));
            from = match.index + whole.length;
            if (listing) parts.push(h('pre', { class: 'wiki-code', tabindex: '0' }, h('code', {}, listing)));
            else if (code) parts.push(h('code', {}, code));
            else if (titles.has(key) && !linked.has(key)) { linked.add(key); parts.push(h('a', { class: 'wiki-link', href: `#${encodeURIComponent(key)}`, onclick: event => { event.preventDefault(); event.stopPropagation(); go(key); } }, label || target || name)); }
            else parts.push(label || target || name);
        }
        return [...parts, text.slice(from)].filter(part => part !== '');
    };
}

/**
 * `view`: { alias, link(text, key), series, go(key), draw(volume, entry), removePicture(volume, entry), talk(volume, entry), showMap(key), drawing(volume, entry) }.
 */
export function drawEntry(entry, view) {
    const { volumes, title, key } = entry, latest = volumes.findLast(({ page }) => page) || null, written = volumes.filter(({ page }) => page);
    /** A paragraph with a button for its places, which opens the words it rests on below it. */
    function told({ text, sources }, { wiki, page }, tag = 'p') {
        const found = sources.map(number => page.sources.find(source => source.number === number)).filter(Boolean), from = source => view.wikiOf(source.book) || wiki, place = source => `${view.series ? `${t('wikiPage.volumeMark', { n: view.numberOf(from(source)) })} · ` : ''}${placeOf(from(source), source)}`, places = [...new Set(found.map(place))];
        if (!found.length) return h(tag, {}, ...view.link(text, key));
        const open = h('button', { type: 'button', class: 'wiki-source', 'aria-expanded': 'false', 'aria-label': t('wikiPage.sourceLabel', { place: places.join(', ') }), onclick: () => { const shown = open.getAttribute('aria-expanded') === 'false'; open.setAttribute('aria-expanded', String(shown)); if (shown) body.after(evidence); else evidence.remove(); } },
            `${places.slice(0, 3).join(', ')}${places.length > 3 ? '…' : ''}`);
        const evidence = h('ul', { class: 'wiki-evidence' }, found.map(source => h('li', {}, h('q', {}, source.quote), ' ', bookLink(from(source), source))));
        const body = h(tag, {}, ...view.link(text, key), ' ', open);
        return body;
    }
    const bookLink = (wiki, { section, quote }) => h('a', { href: `/book/${wiki.book}`, onclick: event => { if (event.ctrlKey || event.metaKey) return; event.preventDefault(); event.stopPropagation(); openPlace({ book: wiki.book, section, quote: quote.replace(/^…|…$/gu, '') }); } }, t('wikiPage.openInBook'));

    function picture(volume) {
        const { wiki, article, picture: created } = volume, state = view.drawing(volume);
        const image = created && h('img', { src: `/api/books/${wiki.book}/wiki/pictures/${encodeURIComponent(article)}?v=${created}`, alt: title, loading: 'lazy' });
        if (state) return h('figure', { class: 'wiki-picture is-busy' }, icon('image'), h('p', {}, state), h('small', {}, t('wikiPage.drawingHint')));
        if (!image) return h('div', { class: 'wiki-picture is-empty' }, h('button', { type: 'button', class: 'wiki-draw', onclick: () => view.draw(volume) }, icon('image'), t('wikiPage.addPicture')));
        return h('figure', { class: 'wiki-picture' }, image, h('figcaption', {}, t('wikiPage.pictureCaption'), h('div', { class: 'wiki-picture-actions' },
            h('button', { type: 'button', onclick: () => view.draw(volume) }, t('wikiPage.redraw')), h('button', { type: 'button', onclick: () => view.removePicture(volume) }, t('wikiPage.removePicture')))));
    }
    const home = volumes.findLast(({ picture: created }) => created) || volumes.at(-1), cards = new Map();
    for (const volume of written) for (const part of volume.page.parts) if (part.kind === 'card') cards.set(part.heading, part.text);
    const box = h('aside', { class: 'wiki-card', 'aria-label': t('wikiPage.factBox', { title }) }, picture(home),
        cards.size > 0 && h('dl', {}, [...cards].map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, ...view.link(value, key))))),
        entry.character && home.wiki.kind === 'fiction' && h('button', { type: 'button', class: 'wiki-talk', 'aria-label': t('wikiPage.talkTo', { name: title }), onclick: () => view.talk(home) }, icon('chat'), t('wikiPage.talk')));

    const quote = latest?.page.parts.find(({ kind }) => kind === 'quote'), lead = latest?.page.parts.filter(({ kind }) => kind === 'lead') || [];
    // What somebody is like is told as it stands last; what happens is told volume by volume.
    const bodies = written.map(volume => ({ volume, sections: [...Map.groupBy(volume.page.parts.filter(({ kind, about }) => kind === 'section' && (volume === latest || !['look', 'personality'].includes(about))), ({ heading }) => heading)] })).filter(({ sections }) => sections.length);
    const chapters = bodies.flatMap(({ volume, sections }, i) => {
        const drawn = sections.map(([heading, parts]) => ({ heading: parts[0].veiled ? t(ABOUT[parts[0].about] || ABOUT.other) : heading, body: parts.map(part => part.text.startsWith('```') ? h('div', { class: 'wiki-listing' }, ...view.link(part.text, key)) : told(part, volume)) }));
        const head = view.series && written.length > 1;
        return drawn.map(({ heading, body }, n) => ({ heading, element: h('section', { tabindex: '-1' }, head && !n && h('h4', { class: 'wiki-history' }, volume.wiki.title), h(head ? 'h5' : 'h4', {}, heading), ...body) }));
    });
    const notes = volumes.filter(({ page, facts }) => !page && facts.length).map(({ wiki, facts }) => h('section', {}, view.series && volumes.length > 1 && h('h4', {}, wiki.title), facts.map(fact => h('div', { class: 'wiki-note' },
        h('p', {}, ...view.link(fact.text, key)),
        h('details', {}, h('summary', {}, t('wikiView.showSource')), h('blockquote', {}, fact.quote), h('span', {}, placeOf(wiki, fact), ' · '), bookLink(wiki, fact))))));
    const ties = tiesOf(entry, view.alias), type = latest?.page.type;
    return h('article', { id: 'wiki-article', tabindex: '-1', lang: LANGUAGES[volumes[0].wiki.language] },
        h('header', {}, h('h3', {}, title), type && h('p', { class: 'wiki-type' }, type)), view.bar(entry),
        h('div', { class: 'wiki-page' }, box, h('div', { class: 'wiki-text' },
            quote && h('blockquote', { class: 'wiki-quote' }, h('p', {}, `“${quote.text}”`), quote.heading && h('footer', {}, `— ${quote.heading}`)),
            lead.length > 0 && h('div', { class: 'wiki-lead' }, lead.map(part => told(part, latest, 'span')).flatMap(part => [part, ' '])),
            chapters.length >= CONTENTS_FROM && h('nav', { class: 'wiki-contents', 'aria-label': t('wikiPage.contents') }, chapters.map(({ heading, element }) => h('button', { type: 'button', onclick: () => { element.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); element.focus({ preventScroll: true }); } }, heading))),
            chapters.map(({ element }) => element), notes,
            ties.length > 0 && h('section', { class: 'wiki-ties' }, h('h4', {}, t('wikiPage.ties')), h('ul', {}, ties.map(({ relation, to, key: other }) => h('li', {}, h('span', {}, relation), ...view.link(`[[${to}]]`, key === other ? null : key)))),
                h('button', { type: 'button', class: 'wiki-on-map', onclick: () => view.showMap(key) }, icon('network'), t('wikiPage.showOnMap'))))));
}

/** The page of a book itself: its summary, author and year. */
export function drawBook({ wiki, page, number, series }, view) {
    const facts = [[t('wikiView.author'), page?.author], [t('wikiView.firstPublished'), page?.year]].filter(([, value]) => value), lead = page?.parts.filter(({ kind }) => kind === 'lead') || [];
    const sections = [...Map.groupBy(page?.parts.filter(({ kind }) => kind === 'section') || [], ({ heading }) => heading)];
    return h('article', { id: 'wiki-article', tabindex: '-1', lang: LANGUAGES[wiki.language] },
        h('header', {}, h('h3', {}, wiki.title), series && h('p', { class: 'wiki-type' }, t('wikiView.bookOfSeries', { series, n: number }))), view.bookBar(wiki),
        facts.length > 0 && h('div', { class: 'wiki-card' }, h('dl', {}, facts.map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, value))))),
        page ? [h('p', { class: 'wiki-lead' }, ...view.link(lead.map(({ text }) => text).join(' '), null)), ...sections.map(([heading, parts]) => h('section', {}, h('h4', {}, parts[0].veiled ? t('wikiPage.story') : heading), parts.map(({ text }) => h('p', {}, ...view.link(text, null)))))]
            : h('p', { class: 'wiki-empty-filter' }, t(wiki.own ? 'wikiView.bookLater' : 'wikiView.bookNotWritten')));
}
