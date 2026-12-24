// The concept map of a wiki: one entry (or the whole book) in the middle, and around it what it is tied to most.
import { h, icon } from '../ui.js';
import { t } from '../../frontend/src/i18n/index.js';
import { subjectKey } from './names.js';
import { tiesOf } from './volumes.js';

const CARDS = 12, MORE = 2;

/** The entries that matter most, none of one topic crowding out the others. */
function mostImportant(open, weights) {
    const left = [...open], taken = [], count = new Map();
    while (left.length && taken.length < CARDS) {
        const worth = ({ key, topic }) => weights.get(key) / (1 + 0.3 * (count.get(topic) || 0));
        const best = left.reduce((a, b) => worth(b) > worth(a) ? b : a);
        left.splice(left.indexOf(best), 1); taken.push(best); count.set(best.topic, (count.get(best.topic) || 0) + 1);
    }
    return taken;
}

/** `state`: { open, alias, weights, title, series, image(entry), typeOf(entry), leadOf(entry), go(key), read(key), center }. */
export function drawConcepts({ open, alias, weights, title, series, image, typeOf, leadOf, go, read, center }) {
    const known = new Map(open.map(entry => [entry.key, entry])), middle = known.get(center), out = middle ? tiesOf(middle, alias).filter(({ key }) => known.has(key)) : [];
    const cards = middle ? [
        ...out.map(({ key, relation }) => ({ entry: known.get(key), relation, away: true })),
        ...open.filter(({ key }) => key !== center && !out.some(tie => tie.key === key)).flatMap(entry => { const tie = tiesOf(entry, alias).find(({ key }) => key === center); return tie ? [{ entry, relation: tie.relation, away: false }] : []; }).sort((a, b) => weights.get(b.entry.key) - weights.get(a.entry.key))
    ].slice(0, CARDS) : mostImportant(open, weights).map(entry => ({ entry }));
    const thumb = (entry, name) => { const src = image(entry); return src && h('img', { class: name, src, alt: '' }); };
    const card = ({ entry, relation, away }) => {
        const more = tiesOf(entry, alias).filter(({ key }) => key !== center && known.has(key)).slice(0, MORE), type = typeOf(entry);
        const element = h('li', { class: 'concept-card' }, relation && h('span', { class: 'concept-relation', 'data-out': String(away) }, relation),
            h('button', { type: 'button', class: 'concept-name', onclick: () => go(entry.key) }, thumb(entry, 'concept-thumb'), h('span', {}, h('strong', {}, entry.title), type && h('small', {}, type))),
            more.length > 0 && h('ul', { class: 'concept-more' }, more.map(({ relation: how, to, key }) => h('li', {}, `${how}: `, h('button', { type: 'button', onclick: () => go(key) }, known.get(key)?.title || to)))));
        return { element, away, label: element.querySelector('.concept-relation') };
    };
    const drawn = cards.map(card), half = Math.ceil(drawn.length / 2), sides = [drawn.slice(0, half), drawn.slice(half)];
    const NS = 'http://www.w3.org/2000/svg', lines = document.createElementNS(NS, 'svg'), heading = h('h3', { tabindex: '-1' }, middle?.title || title);
    lines.setAttribute('aria-hidden', 'true');
    const core = h('div', { class: 'concept-center' }, middle && thumb(middle, 'concept-portrait'), heading, middle && typeOf(middle) && h('p', { class: 'wiki-type' }, typeOf(middle)),
        h('p', { class: 'concept-lead' }, middle ? leadOf(middle) : t(series ? 'conceptMap.introSeries' : 'conceptMap.introBook', { count: open.length })), middle && h('button', { type: 'button', class: 'concept-open', onclick: () => read(center) }, t('conceptMap.openPage')));
    const stage = h('div', { class: `concept-stage${middle ? '' : ' is-book'}` }, lines, h('ul', { class: 'concept-side' }, sides[0].map(({ element }) => element)), core, h('ul', { class: 'concept-side' }, sides[1].map(({ element }) => element)));

    /** Curved lines from the middle to the cards, an arrow in the direction it is read. */
    function connect() {
        if (getComputedStyle(stage).flexDirection === 'column') { lines.replaceChildren(); return; }
        const box = stage.getBoundingClientRect(), from = core.getBoundingClientRect(), shape = (name, values) => { const element = document.createElementNS(NS, name); for (const [key, value] of Object.entries(values)) element.setAttribute(key, value); return element; };
        lines.replaceChildren(...drawn.flatMap(({ element, away, label }, i) => {
            const at = element.querySelector('.concept-name').getBoundingClientRect(), left = i < half, x1 = (left ? from.left : from.right) - box.left, x2 = (left ? at.right : at.left) - box.left, y2 = at.top + at.height / 2 - box.top;
            const y1 = Math.min(from.bottom - 16, Math.max(from.top + 16, at.top + at.height / 2)) - box.top, bend = (x1 + x2) / 2, tip = away === false ? [x1, y1, left ? 1 : -1] : [x2, y2, left ? -1 : 1];
            if (label) { const own = element.getBoundingClientRect(); label.style.left = `${bend + box.left - own.left}px`; label.style.top = `${(y1 + y2) / 2 + box.top - own.top}px`; label.style.maxWidth = `${Math.max(48, Math.abs(x2 - x1) - 26)}px`; }
            return [shape('path', { d: `M${x1} ${y1}C${bend} ${y1} ${bend} ${y2} ${x2} ${y2}` }), ...(middle ? [shape('path', { class: 'concept-arrow', d: `M${tip[0]} ${tip[1]}l${-8 * tip[2]} -4.500v9z` })] : [])];
        }));
    }
    const watch = new ResizeObserver(connect);
    watch.observe(stage);
    const list = h('datalist', { id: 'concept-names' }, open.map(entry => h('option', { value: entry.title })));
    const find = h('input', { type: 'search', list: 'concept-names', placeholder: t('conceptMap.find'), 'aria-label': t('conceptMap.findLabel'), onchange: () => { const key = alias.get(subjectKey(find.value)) || subjectKey(find.value); if (known.has(key)) go(key); } });
    const example = cards.find(({ relation, away }) => relation && away);
    const element = h('section', { class: 'concept-map' }, h('div', { class: 'concept-bar' }, h('div', { class: 'concept-steps' }, middle && h('button', { type: 'button', onclick: () => go(null) }, icon('back'), t('conceptMap.whole'))), find, list), stage,
        example && h('p', { class: 'concept-hint' }, `${t('conceptMap.readArrows')} ${middle.title} → ${example.relation} → ${example.entry.title}.`));
    return { element, focus: () => heading.focus({ preventScroll: true }), stop: () => watch.disconnect() };
}
