// Brings the wikis, their pages and pictures, and the characters over from the old library, as they were written.
import { subjectKey } from '../../../reader-core/wiki/names.js';
import { openWikis } from '../../models/wikis.mjs';

const place = pos => ({ section: pos?.section ?? Math.max(0, (pos?.page || 1) - 1), char: pos?.sectionChar || 0 });
const listed = values => values?.length ? values.join('; ') : null;

export function importWikis(old, store) {
    const { db } = store, wikis = openWikis(store), has = book => Boolean(store.book(book)), counts = { wikis: 0, articles: 0, facts: 0, pages: 0, sources: 0, characters: 0 };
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
    for (const { book_id: book, subject, data } of old.prepare('SELECT book_id, subject, data FROM reader_wiki_pages ORDER BY rowid').all()) {
        if (!has(book)) continue;
        const page = JSON.parse(data), said = (kind, { text, refs = [] }, more) => text ? [{ kind, text, sources: refs, ...more }] : [];
        const parts = [
            ...said('quote', page.quote || {}, { heading: page.quote?.by }), ...page.lead.flatMap(part => said('lead', part)), ...page.card.flatMap(({ label, value, refs }) => said('card', { text: value, refs }, { heading: label })),
            ...page.sections.flatMap(({ title, about, paragraphs }) => paragraphs.flatMap(part => said('section', part, { heading: title, about }))),
            ...page.links.flatMap(({ to, relation, refs, outside }) => said('link', { text: relation, refs }, { heading: to, outside })), ...said('picture', page.picture || {})
        ];
        wikis.putPage({ book, subject: subject === '#book' ? subject : subjectKey(subject), title: page.title || page.name, type: page.type, topic: page.group, continues: page.continues, author: page.author, year: page.year && String(page.year), language: page.language, written: 0, parts, sources: page.refs.map(({ quote, pos }, number) => ({ number, quote, ...place(pos) })) });
        counts.pages += 1; counts.sources += page.refs.length;
    }
    for (const { book_id: book, subject, mime: type, image, created_at: created } of old.prepare('SELECT * FROM reader_wiki_pictures').all()) if (has(book)) wikis.putPicture({ book, subject: subjectKey(subject), type, image, created });
    const add = db.prepare('INSERT OR IGNORE INTO characters VALUES (?, ?, ?, ?, ?, ?)'), draw = db.prepare('INSERT OR IGNORE INTO character_pictures VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const row of old.prepare('SELECT * FROM reader_characters').all()) counts.characters += add.run(row.id, row.scope, row.name, row.gender, row.voice, row.created_at).changes;
    for (const row of old.prepare('SELECT * FROM reader_character_art').all()) draw.run(row.character_id, row.style, row.mime, row.idle, row.talk, row.blink, row.created_at);
    return counts;
}
