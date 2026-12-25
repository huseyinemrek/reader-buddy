// Wikis, wiki background work, pictures, and character voices/portraits.
import { Refusal, body, languageOf, say, written } from '../http.mjs';
import { BOOK_PAGE, subjectKey } from '../../reader-core/wiki/names.js';

// A drawing by a model is an image and nothing more: opened by itself it can run nothing and load nothing.
const picture = ({ type, image }) => ({
    bytes: Buffer.from(image),
    type,
    keep: true,
    headers: { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }
});
const DRAWINGS = ['idle', 'talk', 'blink'];

export function createWikiController() {
    const wikiOf = (wikis, id) => { const found = wikis.find(Number(id)); if (!found) throw new Refusal(404, 'server.noWikiRecord'); return found; };
    const current = (wikis, book) => { const found = wikis.of(book.id); if (!found) throw new Refusal(404, 'server.noWikiRecord'); return found; };

    /** The account and model that work: those that were asked for, checked. */
    async function writer(library, { provider, model, level }) {
        const account = (await library.accounts.list()).find(entry => entry.id === provider);
        const found = account?.models.find(entry => entry.id === model);
        if (!account?.linked || !found) throw new Refusal(409, 'server.badAccountModel');
        const options = { provider, model, level: found.levels.includes(level) ? level : found.levels[0] };
        library.store.keepSetting('writer', options);
        return options;
    }

    const jobsOf = (work, req) => work.list().map(({ error, ...job }) => ({
        ...job,
        error: error?.key ? say(languageOf(req), error.key, error.params) : undefined
    }));
    const begun = (work, req, job) => ({ status: 202, json: { job: job.id, jobs: jobsOf(work, req) } });
    const partOf = (measured, { section, char }) => Math.round(1e5 * measured.share(section, char)) / 1e5;

    /** A wiki whole. `at` is the part of the book (0 to 1) that lies before a thing: the page hides what is further on than the reader. */
    async function whole(library, wiki) {
        const { store, wikis, texts } = library;
        const book = store.book(wiki.book), measured = await texts.measured(book);
        const at = place => partOf(measured, place);
        const pictures = new Map(wikis.pictures(book.id).map(({ subject, created }) => [subject, created]));
        const pages = wiki.current ? wikis.pages(book.id).filter(({ language }) => language === wiki.language) : [];
        const others = new Map([[book.id, measured]]), shown = new Map();   // the books a page draws on
        for (const { subject } of pages) {
            const { id, ...page } = wikis.page(book.id, subject);
            for (const { book: own } of page.sources) {
                if (!others.has(own) && store.book(own)) others.set(own, await texts.measured(store.book(own)));
            }
            shown.set(subject, {
                ...page,
                sources: page.sources.filter(({ book: own }) => others.has(own)).map(source => ({ ...source, at: partOf(others.get(source.book), source) }))
            });
        }
        // A page of the series may begin in a volume that has no entry of that name.
        const names = new Set(wikis.articles(wiki.id).map(({ title }) => subjectKey(title)));
        const own = pages.filter(({ subject }) => subject !== BOOK_PAGE && !names.has(subject)).map(({ title, topic }) => ({ id: 0, topic: topic || title, title, character: null }));
        return {
            ...wiki, current: Boolean(wiki.current), title: book.title, format: book.format, progress: book.progress || 0,
            sections: measured.titles, own: shown.get(BOOK_PAGE) || null, remarks: wikis.remarks(wiki.id),
            articles: [...wikis.articles(wiki.id), ...own].map(({ id, topic, title, character }) => {
                const key = subjectKey(title);
                return {
                    id, key, topic, title, character, page: shown.get(key) || null, picture: pictures.get(key) || null,
                    facts: wikis.facts(id).map(({ text, quote, looks, section, char }) => ({ text, quote, looks, section, char, at: at({ section, char }) })),
                    ties: wikis.ties(id).map(({ relation, other_title: to, section, char }) => ({ relation, to, at: at({ section, char }) }))
                };
            })
        };
    }

    return {
        listWikis: req => ({ json: { wikis: req.library.wikis.list(), writer: req.library.store.setting('writer', null) } }),
        getWiki: async req => ({ json: await whole(req.library, wikiOf(req.library.wikis, req.params.id)), revalidate: true }),
        deleteWiki: req => {
            const { wikis, work } = req.library;
            const wiki = wikiOf(wikis, req.params.id);
            if (work.busy(wiki.book)) throw new Refusal(409, 'server.pagesBusy');
            wikis.remove(wiki.id);
            return { json: {} };
        },
        listWork: req => ({ json: jobsOf(req.library.work, req), noStore: true }),
        deleteWork: req => {
            const { work } = req.library;
            work.stop(req.params.id);
            work.dismiss(req.params.id);
            return { json: jobsOf(work, req) };
        },
        startRead: async req => {
            const book = req.library.find(req.params.id), wanted = await body(req);
            const language = written(wanted.language, 40, 'wiki.language') || 'Türkçe';
            if (wanted.kind && !['fiction', 'nonfiction'].includes(wanted.kind)) throw new Refusal(400, 'server.checkBookDetails');
            return begun(req.library.work, req, req.library.work.add({
                kind: 'read', book: book.id, title: book.title, type: wanted.kind || null,
                language, anew: Boolean(wanted.anew), options: await writer(req.library, wanted)
            }));
        },
        startPages: async req => {
            const book = req.library.find(req.params.id), wanted = await body(req);
            current(req.library.wikis, book);
            return begun(req.library.work, req, req.library.work.add({
                kind: 'pages', book: book.id, title: book.title,
                subject: wanted.subject ? String(wanted.subject).slice(0, 300) : undefined,
                options: await writer(req.library, wanted)
            }));
        },
        startRemark: async req => {
            const book = req.library.find(req.params.id), wanted = await body(req);
            const text = written(wanted.text, 4000, 'wiki.remarkLabel');
            current(req.library.wikis, book);
            if (!text) throw new Refusal(400, 'server.badQuestionText');
            return begun(req.library.work, req, req.library.work.add({
                kind: 'remark', book: book.id, title: book.title,
                subject: wanted.subject ? String(wanted.subject).slice(0, 300) : undefined,
                text, options: await writer(req.library, wanted)
            }));
        },
        getPicture: req => {
            const found = req.library.wikis.picture(req.params.id, req.params.subject);
            if (!found) throw new Refusal(404, 'server.noFile');
            return picture(found);
        },
        startPicture: async req => {
            const book = req.library.find(req.params.id);
            current(req.library.wikis, book);
            const options = await writer(req.library, await body(req)), title = req.library.wikis.page(book.id, req.params.subject)?.title || req.params.subject;
            return begun(req.library.work, req, req.library.work.add({
                kind: 'picture', style: req.library.accounts.providers[options.provider].paints ? 'image' : 'svg',
                book: book.id, title, subject: req.params.subject, options
            }));
        },
        deletePicture: req => {
            req.library.wikis.removePicture(req.params.id, req.params.subject);
            return { json: {} };
        },
        listCharacters: async req => {
            const book = req.library.find(req.params.id);
            return { json: { wiki: Boolean(req.library.wikis.of(req.params.id)), characters: await req.library.characters.list(book) } };
        },
        updateCharacter: async req => {
            const person = await req.library.characters.open(req.library.find(req.params.id), req.params.key);
            const { voice } = await body(req);
            if (!person) throw new Refusal(404, 'server.noCharacter');
            if (voice !== null && !/^[\w()-]{1,120}$/u.test(voice || '')) throw new Refusal(400, 'server.badEdit');
            req.library.characters.setVoice(person.id, voice);
            return { json: {} };
        },
        startPortrait: async req => {
            const book = req.library.find(req.params.id);
            const person = await req.library.characters.open(book, req.params.key);
            if (!person) throw new Refusal(404, 'server.noCharacter');
            const { style = 'svg', ...asked } = await body(req), options = await writer(req.library, asked);
            if (!['svg', 'image'].includes(style)) throw new Refusal(400, 'server.badEdit');
            if (style === 'image' && !req.library.accounts.providers[options.provider].paints) throw new Refusal(409, 'server.noImages');
            return begun(req.library.work, req, req.library.work.add({
                kind: 'portrait', style, book: book.id, title: person.name, subject: req.params.key,
                character: person, looks: req.library.characters.looks(person), options
            }));
        },
        getCharacterDrawing: req => {
            const { id, style, face } = req.params;
            const found = DRAWINGS.includes(face) && req.library.store.db.prepare(`SELECT type, ${face} AS image FROM character_pictures WHERE character = ? AND style = ?`).get(id, style);
            if (!found) throw new Refusal(404, 'server.noDrawing');
            return picture(found);
        }
    };
}
