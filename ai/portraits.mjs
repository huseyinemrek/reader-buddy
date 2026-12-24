// Pictures a model draws as SVG: of an entry, and of a character with a speaking and a blinking face.
// They are only ever shown as images, where nothing in them can run (server/routes/wiki.mjs).
import { ModelTrouble } from './session.mjs';

const ARTIST = 'You are an illustrator who draws in SVG. Answer with one complete <svg> element and nothing else. No scripts, no text, no links, no images from elsewhere.', LONGEST = 200000;

function svgOf(answer) {
    const svg = /<svg\b[\s\S]*<\/svg>/iu.exec(answer)?.[0];
    if (!svg || svg.length > LONGEST) throw new ModelTrouble('noDrawing', {});
    return /\bxmlns=/u.test(svg.slice(0, svg.indexOf('>'))) ? svg : svg.replace(/<svg\b/iu, '<svg xmlns="http://www.w3.org/2000/svg"');
}

export async function drawEntry({ wikis, book, subject, run }) {
    const page = wikis.page(book.id, subject), wiki = wikis.of(book.id), article = wikis.articles(wiki.id).find(({ title }) => title === page?.title);
    const told = page?.parts.find(({ kind }) => kind === 'picture')?.text || (article ? wikis.facts(article.id).map(({ looks, text }) => looks || text).slice(0, 12).join('\n') : '');
    const image = svgOf(await run({ system: ARTIST, prompt: `Draw this for the encyclopedia of "${book.title}", as a rich, painterly illustration with light, depth and a background, viewBox 0 0 512 512:\n${page?.title || subject}\n${told}` }));
    wikis.putPicture({ book: book.id, subject, type: 'image/svg+xml', image: Buffer.from(image) });
}

export async function drawCharacter({ store, character, looks, book, run }) {
    const answer = svgOf(await run({
        system: ARTIST, prompt: `Draw the portrait of ${character.name} from "${book}": head and shoulders, facing the reader, viewBox 0 0 512 512, flat background. Warm, expressive and true to these words of the book:
${looks.join('\n').slice(0, 6000)}
Three groups change with the face and stand on top of all the rest, in the same place: <g id="mouth-closed">, <g id="mouth-open"> and <g id="eyes-closed"> (the closed lids that cover the open eyes). Draw the open eyes with everything else.`
    }));
    const hide = (...names) => Buffer.from(names.reduce((svg, name) => svg.replace(new RegExp(`<g\\b(?=[^>]*\\bid=["']${name}["'])`, 'u'), '<g display="none"'), answer));
    if (!['mouth-closed', 'mouth-open', 'eyes-closed'].every(name => new RegExp(`\\bid=["']${name}["']`, 'u').test(answer))) throw new ModelTrouble('noDrawing', {});
    store.db.prepare('INSERT INTO character_pictures VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (character, style) DO UPDATE SET type = excluded.type, idle = excluded.idle, talk = excluded.talk, blink = excluded.blink, created = excluded.created')
        .run(character.id, 'svg', 'image/svg+xml', hide('mouth-open', 'eyes-closed'), hide('mouth-closed', 'eyes-closed'), hide('mouth-open'), Date.now());
}
