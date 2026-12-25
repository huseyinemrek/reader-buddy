// All that a reader has, as folders and files to look through and take along. Nothing is written for it: the tree is made
// while it is walked, from the library's folder and database. A path is made of `name`s that stay; `title` is what is read.
// Keys and sign-ins of accounts are no part of it.
import fs from 'node:fs';
import path from 'node:path';
import { buildVault, parseFrontmatter } from '../../ai/vault/obsidian.mjs';
import { shortHash } from '../../ai/vault/markdown.mjs';
import { Refusal, say } from '../http.mjs';

const EXTENSION = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' };
const folder = (name, title, list, more) => ({ name, title, list, ...more });
const text = (name, title, words, more) => ({ name, title, size: Buffer.byteLength(words), read: () => ({ bytes: Buffer.from(words) }), ...more });
function disk(name, title, file, more) {
    const facts = fs.statSync(file, { throwIfNoEntry: false });
    return facts && { name, title, size: facts.size, at: facts.mtimeMs, read: () => ({ file }), ...more };
}
const picture = (name, title, type, bytes, at) => ({ name: `${name}.${EXTENSION[type]}`, title: `${title}.${EXTENSION[type]}`, at, size: bytes.length, read: () => ({ bytes: Buffer.from(bytes) }) });

function rootsOf(library, language) {
    const { store, wikis, texts, calls, companion, work } = library, t = (key, params) => say(language, key, params), books = store.books();
    const vault = () => [...buildVault({ store, graph: work.mapStore.loadGraph(), language }).files].map(([name, words]) => ({ name: path.basename(name), title: `${/^# (.+)$/mu.exec(words)?.[1] || t('files.map')}.md`, words, facts: parseFrontmatter(words).data }));
    const cover = book => library.show(book).cover;

    const wikiOf = book => () => [
        folder('entries', t('files.entries'), () => vault().filter(({ facts }) => facts.type === 'wiki' && facts.book_id === book.id).map(({ name, title, words }) => text(name, title, words))),
        folder('pages', t('files.pages'), () => wikis.pages(book.id).map(page => text(`${page.id}.md`, `${page.title}.md`, `# ${page.title}\n\n${page.body}`, { at: page.written }))),
        folder('pictures', t('files.pictures'), () => wikis.pictures(book.id).map(({ subject, created }) => { const { type, image } = wikis.picture(book.id, subject); return picture(shortHash(subject), subject, type, image, created); }))
    ];
    const charactersOf = () => store.db.prepare('SELECT id, name FROM characters WHERE id IN (SELECT character FROM character_pictures) ORDER BY name').all().map(({ id, name }) => folder(id, name, () =>
        store.db.prepare('SELECT * FROM character_pictures WHERE character = ?').all(id).flatMap(art => ['idle', 'talk', 'blink'].map(face => picture(`${art.style}-${face}`, `${name} ${face}`, art.type, art[face], art.created)))));
    const notesOf = () => [...Map.groupBy(store.notes(), ({ book }) => book)].map(([id, own]) => {
        const { title } = store.book(id);
        return text(`${id}.md`, `${title}.md`, `# ${title}\n\n${own.map(({ quote, text: words }) => [quote && `> ${quote.replace(/\n/gu, '\n> ')}`, words].filter(Boolean).join('\n\n')).join('\n\n---\n\n')}\n`, { at: Math.max(...own.map(({ created }) => created)) });
    });
    // A chat brought over from the old app has no session of Pi until it goes on; what was said in it is in the database alone.
    const chatsOf = () => store.chats().map(({ id, title, updated }) => disk(`${id}.jsonl`, `${title}.jsonl`, companion.sessionFile(id))
        || text(`${id}.md`, `${title}.md`, `# ${title}\n\n${store.messages(id).map(({ role, text: words }) => `**${t(role === 'user' ? 'files.you' : 'files.model')}**\n\n${words}`).join('\n\n---\n\n')}\n`, { at: updated }));
    const callsOf = async () => {
        const names = fs.readdirSync(calls.folder).sort();
        return (await calls.list()).flatMap(call => {
            const title = [call.kind && t(`calls.kinds.${call.kind}`), call.label].filter(Boolean).join(' · '), session = names.find(name => name.endsWith(`_${call.id}.jsonl`));
            return [
                session && disk(`${call.id}.jsonl`, `${title}.jsonl`, path.join(calls.folder, session), { at: call.at, link: `/calls?id=${call.id}` }),
                ...names.filter(name => name.startsWith(`${call.id}-`)).map((name, i) => disk(name, `${title} ${i + 1}${path.extname(name)}`, path.join(calls.folder, name)))
            ];
        });
    };
    return [
        folder('books', t('files.books'), () => books.flatMap(book => [
            disk(book.file, `${book.title}${path.extname(book.file)}`, library.fileOf(book), { link: `/book/${book.id}`, cover: cover(book) }),
            book.text_file && disk(book.text_file, `${book.title} (${t('files.withText')})${path.extname(book.text_file)}`, library.fileOf(book, { text: true }), { link: `/book/${book.id}`, cover: cover(book) })
        ])),
        folder('texts', t('files.texts'), () => books.map(book => {
            const name = texts.name(book), title = `${book.title}.txt`, file = path.join(texts.folder, name);
            return disk(name, title, file) || { name, title, read: async () => { await texts.ready(book); return { file }; } };   // made when it is first asked for
        })),
        folder('notes', t('files.notes'), notesOf),
        folder('wiki', t('files.wiki'), () => books.filter(({ id }) => wikis.of(id) || wikis.pages(id).length).map(book => folder(book.id, book.title, wikiOf(book), { cover: cover(book) }))),
        folder('map', t('files.map'), () => {
            const graph = work.mapStore.loadGraph();
            return graph ? [
                ...vault().filter(({ facts }) => facts.type !== 'wiki').map(({ name, title, words }) => text(name, title, words)),
                text('map.json', 'map.json', JSON.stringify(graph, null, 1))
            ] : [];
        }),
        folder('characters', t('files.characters'), charactersOf),
        folder('chats', t('files.chats'), chatsOf),
        folder('calls', t('files.calls'), callsOf)
    ];
}

/** What lies at `address` ("wiki/<book>/pages"): { trail, entry }, `trail` being the folders that lead there. */
export async function findFile(library, address, language) {
    let entry = folder('', say(language, 'files.title'), () => rootsOf(library, language));
    const trail = [entry];
    for (const name of address.split('/').filter(Boolean)) {
        entry = (await entry.list?.() || []).find(inner => inner?.name === name);
        if (!entry) throw new Refusal(404, 'server.noFile');
        trail.push(entry);
    }
    return { trail, entry };
}
