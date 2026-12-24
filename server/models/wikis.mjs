// The wikis in the database: entries with their facts, long pages, pictures. Everything is found by the name of its subject.
import { subjectKey } from '../../reader-core/wiki/names.js';

export function openWikis(store) {
    const { db } = store, sql = new Map(), run = text => { if (!sql.has(text)) sql.set(text, db.prepare(text)); return sql.get(text); };
    const parts = page => run('SELECT kind, heading, about, text, outside, sources FROM wiki_page_parts WHERE page = ? ORDER BY place').all(page).map(part => ({ ...part, outside: Boolean(part.outside), sources: JSON.parse(part.sources) }));
    return {
        /** Every wiki of every book, the newest first. */
        list: () => run(`SELECT wikis.*, (SELECT count(*) FROM wiki_articles WHERE wiki = wikis.id) AS articles FROM wikis ORDER BY current DESC, created DESC`).all().map(row => ({ ...row, current: Boolean(row.current) })),
        find: id => run('SELECT * FROM wikis WHERE id = ?').get(id),
        of: book => run('SELECT * FROM wikis WHERE book = ? AND current').get(book),
        remove: id => store.atOnce(() => {
            const wiki = run('SELECT * FROM wikis WHERE id = ?').get(id);
            run('DELETE FROM wikis WHERE id = ?').run(id);
            if (!run('SELECT 1 FROM wikis WHERE book = ?').get(wiki.book)) for (const table of ['wiki_pages', 'wiki_pictures']) run(`DELETE FROM ${table} WHERE book = ?`).run(wiki.book);
        }),
        /** Begins a new wiki; the one that was there stays as an earlier version, and its pages, written from other entries, go. */
        begin({ book, kind, language, model }) {
            let id;
            store.atOnce(() => {
                run('UPDATE wikis SET current = 0 WHERE book = ?').run(book); run('DELETE FROM wiki_pages WHERE book = ?').run(book);
                id = Number(run('INSERT INTO wikis (book, kind, language, model, created, read_to) VALUES (?, ?, ?, ?, ?, 1)').run(book, kind || 'fiction', language, model, Date.now()).lastInsertRowid);
            });
            return this.find(id);
        },
        articles: wiki => run('SELECT * FROM wiki_articles WHERE wiki = ? ORDER BY place, id').all(wiki),
        /** "Topic: Title; Title", a line for each topic. */
        titles(wiki) {
            const topics = Map.groupBy(this.articles(wiki), ({ topic }) => topic);
            return [...topics].map(([topic, own]) => `${topic}: ${own.map(({ title }) => title).join('; ')}`);
        },
        notes: wiki => run('SELECT * FROM book_notes WHERE wiki = ? ORDER BY place').all(wiki),
        facts: article => run('SELECT * FROM wiki_facts WHERE article = ? ORDER BY section, char, place').all(article),
        ties: article => run('SELECT wiki_ties.*, wiki_articles.title AS other_title FROM wiki_ties JOIN wiki_articles ON wiki_articles.id = other WHERE article = ? ORDER BY wiki_ties.id').all(article),
        /** Adds what a stretch gave. An entry that is there under the same name is added to. `placeOf(line)` gives a line's place. */
        addReading(wiki, { entries, notes = [], themes = [], topics: index = [], noteTies = [] }, placeOf, { kind, readTo }) {
            store.atOnce(() => {
                const known = new Map(this.articles(wiki).map(article => [subjectKey(article.title), article])), topics = new Map([...known.values()].map(({ topic }) => [subjectKey(topic), topic]));
                let place = known.size;
                for (const { topic, title, character, names, facts } of entries) {
                    const key = subjectKey(title), home = topics.get(subjectKey(topic)) || topic;
                    topics.set(subjectKey(topic), home);
                    if (!known.has(key)) {
                        const { lastInsertRowid } = run('INSERT INTO wiki_articles (wiki, place, topic, title, character, names) VALUES (?, ?, ?, ?, ?, ?)').run(wiki, place++, home, title, character, names.join('; ') || null);
                        known.set(key, { id: Number(lastInsertRowid), character, names: names.join('; ') });
                    }
                    const article = known.get(key), all = [...new Set([...(article.names || '').split('; '), ...names].filter(Boolean))].slice(0, 8).join('; ');
                    run('UPDATE wiki_articles SET character = coalesce(character, ?), names = ? WHERE id = ?').run(character, all || null, article.id);
                    article.names = all;
                    let count = run('SELECT count(*) AS n FROM wiki_facts WHERE article = ?').get(article.id).n;
                    for (const { text, quote, line, looks, manner } of facts) {
                        const { section, char } = placeOf(line);
                        if (!run('SELECT 1 FROM wiki_facts WHERE article = ? AND text = ?').get(article.id, text)) run('INSERT INTO wiki_facts (article, place, text, quote, section, char, looks, manner) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(article.id, count++, text, quote, section, char, looks, manner);
                    }
                }
                for (const { title, ties } of entries) for (const { relation, other, line } of ties) {
                    const from = known.get(subjectKey(title)), to = known.get(subjectKey(other)), { section, char } = placeOf(line);
                    if (to && to !== from) run('INSERT OR IGNORE INTO wiki_ties (article, other, relation, section, char) VALUES (?, ?, ?, ?, ?)').run(from.id, to.id, relation, section, char);
                }
                const add = (table, columns, rows) => { let at = run(`SELECT count(*) AS n FROM ${table} WHERE wiki = ?`).get(wiki).n; for (const row of rows) { const spot = placeOf(row.line); run(`INSERT INTO ${table} (wiki, place, section, char, ${columns.join(', ')}) VALUES (?, ?, ?, ?, ${columns.map(() => '?').join(', ')})`).run(wiki, at++, spot.section, spot.char, ...columns.map(column => row[column] ?? null)); } };
                add('book_notes', ['title', 'kind', 'text', 'quote'], notes); add('book_themes', ['title', 'text', 'quote'], themes); add('book_topics', ['title', 'article'], index);
                const noted = new Map(run('SELECT id, title FROM book_notes WHERE wiki = ? ORDER BY id').all(wiki).map(({ id, title }) => [subjectKey(title), id]));
                for (const { from, other, relation, why } of noteTies) { const a = noted.get(subjectKey(from)), b = noted.get(subjectKey(other)); if (a && b && a !== b) run('INSERT OR IGNORE INTO book_note_ties (note, other, relation, why) VALUES (?, ?, ?, ?)').run(a, b, relation, why); }
                run('UPDATE wikis SET kind = ?, read_to = ? WHERE id = ?').run(kind, readTo, wiki);
            });
        },
        pages: book => run('SELECT * FROM wiki_pages WHERE book = ?').all(book),
        /** A long page with its parts and sources, or null. */
        page(book, subject) {
            const page = run('SELECT * FROM wiki_pages WHERE book = ? AND subject = ?').get(book, subject);
            return page ? { ...page, covers: JSON.parse(page.covers || 'null'), parts: parts(page.id), sources: run('SELECT number, coalesce(book, ?) AS book, quote, section, char FROM wiki_page_sources WHERE page = ? ORDER BY number').all(book, page.id) } : null;
        },
        putPage({ book, subject, title, type = null, topic = null, continues = null, author = null, year = null, language, written = Date.now(), covers = null, parts: own, sources }) {
            store.atOnce(() => {
                run('DELETE FROM wiki_pages WHERE book = ? AND subject = ?').run(book, subject);
                for (const other of covers || []) run('DELETE FROM wiki_pages WHERE book = ? AND subject = ? AND covers IS NOT NULL').run(other, subject);
                const page = Number(run('INSERT INTO wiki_pages (book, subject, title, type, topic, continues, author, year, language, written, covers) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(book, subject, title, type, topic, continues, author, year, language, written, covers && JSON.stringify(covers)).lastInsertRowid);
                own.forEach((part, i) => run('INSERT INTO wiki_page_parts (page, place, kind, heading, about, text, outside, sources) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(page, i, part.kind, part.heading ?? null, part.about ?? null, part.text, part.outside ? 1 : 0, JSON.stringify(part.sources || [])));
                sources.forEach(({ number, book: from = null, quote, section, char }) => run('INSERT OR IGNORE INTO wiki_page_sources (page, number, book, quote, section, char) VALUES (?, ?, ?, ?, ?, ?)').run(page, number, from, quote, section, char));
            });
        },
        pictures: book => run('SELECT subject, created FROM wiki_pictures WHERE book = ?').all(book),
        picture: (book, subject) => run('SELECT type, image FROM wiki_pictures WHERE book = ? AND subject = ?').get(book, subject),
        putPicture: ({ book, subject, type, image, created = Date.now() }) => run('INSERT INTO wiki_pictures VALUES (?, ?, ?, ?, ?) ON CONFLICT (book, subject) DO UPDATE SET type = excluded.type, image = excluded.image, created = excluded.created').run(book, subject, type, image, created),
        removePicture: (book, subject) => run('DELETE FROM wiki_pictures WHERE book = ? AND subject = ?').run(book, subject).changes > 0,
        remarks: wiki => run('SELECT * FROM wiki_remarks WHERE wiki = ? ORDER BY created').all(wiki),
        addRemark: ({ wiki, text, answer = null, turn = null, created = Date.now() }) => run('INSERT INTO wiki_remarks (wiki, text, answer, turn, created) VALUES (?, ?, ?, ?, ?)').run(wiki, text, answer, turn, created)
    };
}
