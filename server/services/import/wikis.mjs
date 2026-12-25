// Brings the wikis, their pages and pictures, and the characters over from the old library, as they were written.
import { groupSeries } from '../../../reader-core/order.js';
import { BOOK_PAGE, subjectKey } from '../../../reader-core/wiki/names.js';
import { escaped, htmlOf } from '../../../reader-core/wiki/parts.js';
import { openWikis } from '../../models/wikis.mjs';

const place = pos => ({ section: pos?.section ?? Math.max(0, (pos?.page || 1) - 1), char: pos?.sectionChar || 0 });
const listed = values => values?.length ? values.join('; ') : null;

const from = numbers => numbers.length ? ` data-from="${[...new Set(numbers)].join(',')}"` : '', CONTENTS_FROM = 4;

/** One page out of the pages an entry had in each volume: [{ book, title, page }], in the order of the series. */
export function joinPages(volumes) {
    const cards = [], ties = new Map(), sources = [], headings = [], texts = [], [{ page: first }] = volumes, joint = volumes.length > 1;
    for (const { book, title, page } of volumes) {
        const base = sources.length, own = (refs = []) => refs.map(number => base + number);
        const paragraph = ({ text, refs }) => { const words = htmlOf(text); return words.startsWith('<pre>') ? words.replace('<pre>', `<pre${from(own(refs))}>`) : `<p${from(own(refs))}>${words}</p>`; };
        const heading = (level, name, refs = []) => { if (level === 'h2') headings.push(name); return `<${level}${level === 'h2' ? ` id="part-${headings.length}"` : ''}${from(refs)}>${escaped(name)}</${level}>`; };
        sources.push(...page.refs.map(({ quote, pos }, number) => ({ number: base + number, book, quote, ...place(pos) })));
        for (const { label, value, refs } of page.card) if (!cards.some(card => card.label === label && card.value === value)) cards.push({ label, value, refs: own(refs) });
        for (const { to, relation, refs } of page.links) ties.set(subjectKey(to), { to, relation, sources: own(refs) });   // as it stands last
        const lead = page.lead.map(({ text, refs }) => `<span${from(own(refs))}>${htmlOf(text)}</span>`).join(' '), { text: words, by, refs: said } = page.quote || {};
        if (page === first) texts.push(`<p class="lead">${lead}</p>`);
        if (joint) texts.push(`<section>${heading('h2', title)}`, page === first ? '' : `<p>${lead}</p>`);
        if (words) texts.push(`<blockquote${from(own(said))}>“${escaped(words)}”${by ? `<cite>${escaped(by)}</cite>` : ''}</blockquote>`);
        // A heading may give away what is told below it.
        for (const { title: name, paragraphs } of page.sections) texts.push(`<section>${heading(joint ? 'h3' : 'h2', name, own(paragraphs.flatMap(({ refs }) => refs || [])))}${paragraphs.map(paragraph).join('')}</section>`);
        if (joint) texts.push('</section>');
    }
    const box = cards.length ? `<aside class="infobox"><table>${cards.map(({ label, value, refs }) => `<tr${from(refs)}><th>${escaped(label)}</th><td>${htmlOf(value)}</td></tr>`).join('')}</table></aside>` : '', [lead, ...rest] = texts;
    const contents = headings.length >= CONTENTS_FROM ? `<nav><ul>${headings.map((name, i) => `<li><a href="#part-${i + 1}">${escaped(name)}</a></li>`).join('')}</ul></nav>` : '';
    return {
        type: first.type, topic: first.group, author: first.author, year: first.year && String(first.year), language: first.language, look: first.picture?.text || null, body: box + lead + contents + rest.join(''),
        ties: [...ties.values()], sources, covers: volumes.map(({ book }) => book)
    };
}
/** The pages, one for an entry of a series; a later volume that had it under a fuller name (`continues`) gets the name it began with. */
function importPages(old, store) {
    const wikis = openWikis(store), rows = old.prepare('SELECT book_id AS book, subject, data FROM reader_wiki_pages ORDER BY rowid').all().map(({ data, ...row }) => ({ ...row, page: JSON.parse(data) }));
    let pages = 0;
    for (const { books } of groupSeries(store.books())) {
        const names = new Map(), entries = new Map();
        for (const { id: book, title } of books) for (const { subject, page } of rows.filter(row => row.book === book)) {
            if (subject === BOOK_PAGE) { wikis.putPage({ ...joinPages([{ book, title, page }]), covers: null, book, subject, title, written: 0 }); pages += 1; continue; }
            const key = subjectKey(subject), begun = page.continues && subjectKey(page.continues), name = names.get(begun) || names.get(key) || { key: begun || key, title: page.continues || page.name || page.title };
            names.set(key, name);
            if (name.key !== key) {
                for (const wiki of wikis.list().filter(own => own.book === book)) for (const article of wikis.articles(wiki.id)) if (subjectKey(article.title) === key) store.db.prepare('UPDATE wiki_articles SET title = ?, names = ? WHERE id = ?').run(name.title, article.title, article.id);
                store.db.prepare('UPDATE OR IGNORE wiki_pictures SET subject = ? WHERE book = ? AND subject = ?').run(name.key, book, key);
            }
            if (!entries.has(name.key)) entries.set(name.key, { title: name.title, volumes: [] });
            entries.get(name.key).volumes.push({ book, title, page });
        }
        for (const [subject, { title, volumes }] of entries) { wikis.putPage({ ...joinPages(volumes), book: volumes[0].book, subject, title, written: 0 }); pages += 1; }
    }
    return pages;
}

export function importWikis(old, store) {
    const { db } = store, wikis = openWikis(store), has = book => Boolean(store.book(book)), counts = { wikis: 0, articles: 0, facts: 0, pages: 0, characters: 0 };
    const addWiki = db.prepare('INSERT INTO wikis (book, current, kind, language, model, created) VALUES (?, ?, ?, ?, ?, ?)'), addArticle = db.prepare('INSERT INTO wiki_articles (wiki, place, topic, title, character) VALUES (?, ?, ?, ?, ?)');
    const addFact = db.prepare('INSERT INTO wiki_facts (article, place, text, quote, section, char, looks, manner) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    store.atOnce(() => {
        for (const { book_id: book, scope, data } of old.prepare('SELECT book_id, scope, data FROM reader_wikis ORDER BY rowid').all()) {
            if (!has(book)) continue;
            const { kind, language, model, created, groups, remarks = [] } = JSON.parse(data), wiki = addWiki.run(book, scope === `unified:${book}` ? 1 : 0, kind, language, model || null, created).lastInsertRowid;
            counts.wikis += 1;
            groups.flatMap(group => group.articles.map(article => ({ ...article, topic: group.title }))).forEach(({ topic, title, character, paragraphs }, i) => {
                const article = addArticle.run(wiki, i, topic, title, character || null).lastInsertRowid;
                counts.articles += 1;
                paragraphs.forEach(({ text, quote, pos, visualTraits, personaTraits }, n) => { const { section, char } = place(pos); addFact.run(article, n, text, quote, section, char, listed(visualTraits), listed(personaTraits)); counts.facts += 1; });
            });
            for (const { text, at } of remarks) wikis.addRemark({ wiki, text, created: at });
        }
    });
    for (const { book_id: book, subject, mime: type, image, created_at: created } of old.prepare('SELECT * FROM reader_wiki_pictures').all()) if (has(book)) wikis.putPicture({ book, subject: subjectKey(subject), type, image, created });
    counts.pages = importPages(old, store);
    const add = db.prepare('INSERT OR IGNORE INTO characters VALUES (?, ?, ?, ?, ?, ?)'), draw = db.prepare('INSERT OR IGNORE INTO character_pictures VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const row of old.prepare('SELECT * FROM reader_characters').all()) counts.characters += add.run(row.id, row.scope, row.name, row.gender, row.voice, row.created_at).changes;
    for (const row of old.prepare('SELECT * FROM reader_character_art WHERE character_id IN (SELECT id FROM reader_characters)').all()) draw.run(row.character_id, row.style, row.mime, row.idle, row.talk, row.blink, row.created_at);
    return counts;
}
