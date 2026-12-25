// The wikis: what a model's answer is made of, reading a book into entries, writing pages, mending, and talking with a character.
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { missedNames, readEntries } from '../ai/wiki/reading.mjs';
import { groupSubjects, readPages } from '../ai/wiki/pages.mjs';
import { fauxAccounts, makeEpub, startServer } from './helpers.mjs';

import { entriesOf, limitOf } from '../reader-core/wiki/volumes.js';
import { partsOf } from '../reader-core/wiki/parts.js';
import { joinPages } from '../server/services/import/wikis.mjs';

const LINES = ['=== chapter 1: One ===', 'Edda is tall and has white hair.', 'She says: Mind the wick.', '', 'Tobias is washed ashore.'], PASSAGES = new Map(LINES.map((line, i) => [i + 1, line]).filter(([, line]) => line));

test('only what rests on a line that was shown is taken, and an answer that breaks off keeps what it had', () => {
    const answer = '@kind fiction\n@topic People\n@entry Edda | female\n@names Edda; Mrs Marsh\nShe keeps the light. [2]\n@looks white hair; red coat\n@manner “Mind the wick.”\nInvented. [99]\nWithout a source.\n@tie shelters | Tobias [5]\n@entry Nobody\nNo source here.\n@entry Tobias\nHe comes from the sea. [5]\n@entry Broken';
    const found = readEntries(answer, { lines: LINES, from: 1, to: 5 });
    assert.deepEqual([found.kind, found.ended, found.last, found.entries.map(({ title }) => title)], ['fiction', false, 5, ['Edda', 'Tobias']]);
    const [{ facts, ties, names, character }] = found.entries;
    assert.deepEqual(facts, [{ text: 'She keeps the light.', line: 2, looks: 'white hair', manner: null, quote: LINES[1] }]);
    assert.deepEqual([ties, names, character], [[{ relation: 'shelters', other: 'Tobias', line: 5 }], ['Edda', 'Mrs Marsh'], 'female']);
});

test('a page keeps its body, its numbers and its ties; one that broke off is left out', () => {
    const answer = `@page 0
@type keeper
@link child | tobias [5]
@link cat | Mog [5]
@link ghost | Nobody [77]
@picture Tall, white hair. [2]
@body
<style>@page { margin: 0 } .x { color: red }</style>
<aside class="infobox"><table><tr data-from="2,99"><th>Hair</th><td>white &amp; long</td></tr></table></aside>
<p class="lead">She is <b>tall</b>. She waits for [[Tobias|the boy]].</p>
<h2>At night</h2><p data-from="2-3">She stands there.</p>
<blockquote data-from="3">Mind the wick.<cite>Edda</cite></blockquote><blockquote data-from="3">Mind the lamp.</blockquote>
<pre data-from="2,3"></pre>
@page 1
@body
<p class="lead">Half`;
    const pages = readPages(answer, { passages: PASSAGES, titles: ['Edda', 'Tobias'] }), page = pages.get(0);
    assert.deepEqual([[...pages.keys()], page.type, page.look, page.whole, [...page.used].sort()], [[0], 'keeper', 'Tall, white hair.', true, [2, 3, 5]]);
    assert.deepEqual(page.ties, [{ relation: 'child', to: 'Tobias', sources: [5] }, { relation: 'cat', to: 'Mog', sources: [5] }]);
    assert.match(page.body, /@page \{ margin: 0 \}/u); assert.doesNotMatch(page.body, /99|Mind the lamp/u);   // no passage says so
    assert.deepEqual(partsOf(page.body).map(({ kind, heading, text, sources }) => [kind, heading, text, sources]), [
        ['card', 'Hair', 'white & long', [2]], ['lead', null, 'She is tall. She waits for the boy.', []], ['section', 'At night', 'She stands there.', [2, 3]],
        ['quote', 'At night', 'Mind the wick.Edda', [3]], ['section', 'At night', `${LINES[1]} ${LINES[2]}`, [2, 3]]
    ]);
    assert.equal(readPages('@body\n<p class="lead">She is tall.</p>\n@end', { passages: PASSAGES, titles: [] }).get(0).whole, false, 'a page without a body is asked for once more');
    assert.deepEqual(groupSubjects([9000, 2000, 2000, 12000, 2000].map((size, i) => ({ i, size }))).map(group => group.map(({ i }) => i)), [[0], [1, 2, 4], [3]]);
});

test('a book is read into a wiki, goes on where it stopped, gets a page, is mended and undone, and its people talk', async t => {
    const { accounts, model } = await fauxAccounts(t), { call, store } = await startServer(t, { accounts }), book = (await call('POST', '/books?name=x.epub', makeEpub({ chapters: 2, paragraphs: 6 }))).json;
    const writer = { provider: model.provider.id, model: 'm' }, asked = [], say = answer => context => { asked.push(context.messages.at(-1).content.map(({ text }) => text).join('')); return fauxAssistantMessage(answer); };
    const settled = async () => { for (;;) { const { json } = await call('GET', '/wiki-work'); if (json.every(({ state }) => !['waiting', 'working'].includes(state))) return json; await new Promise(resolve => setTimeout(resolve, 30)); } };
    model.setResponses([say('@kind fiction\n@topic People\n@entry Lampman | male\nHe lights it. [3]'), say(`@topic People\n@entry Lampman\nLater he sleeps. [15]\n@end`)]);
    assert.equal((await call('POST', `/books/${book.id}/wiki`, { ...writer, language: 'English' })).status, 202);
    assert.equal((await settled())[0].state, 'done');
    assert.match(asked[1], /Lampman/u); assert.doesNotMatch(asked[1], /\n\[2\] /u);   // it went on behind the last line that was used
    const [{ id }] = (await call('GET', '/wikis')).json.wikis, wiki = (await call('GET', `/wikis/${id}`)).json;
    assert.deepEqual([wiki.kind, wiki.read_to, wiki.articles.map(({ title, facts }) => [title, facts.length])], ['fiction', null, [['Lampman', 2]]]);
    const [first, second] = wiki.articles[0].facts;
    assert.ok(first.at < 0.2 && second.at > 0.5 && first.quote.startsWith('1.1 The lamp'));

    model.setResponses([say('@page 0\n@body\n<p class="lead">He keeps the lamp.</p><h2>Night</h2><p data-from="105">He sleeps.</p>\n@end')]);
    await call('POST', `/books/${book.id}/wiki/pages`, { ...writer, subject: 'lampman' }); await settled();
    const page = async () => (await call('GET', `/wikis/${id}`)).json.articles[0].page;
    assert.match((await page()).body, /He sleeps/u); assert.deepEqual((await page()).covers, [book.id]);

    model.setResponses([() => fauxAssistantMessage(fauxToolCall('bash', { command: `sql "UPDATE wiki_facts SET text = 'He lights the lamp.' WHERE text = 'He lights it.'"` })), say('Mended.')]);
    await call('POST', `/books/${book.id}/wiki/remarks`, { ...writer, text: 'Which light?' });
    const remark = (await settled()).at(-1), texts = () => store.db.prepare('SELECT text FROM wiki_facts ORDER BY id').all().map(({ text }) => text);
    assert.deepEqual([remark.answer, texts()[0]], ['Mended.', 'He lights the lamp.']);
    await call('POST', `/undo/${remark.turn}`);
    assert.equal(texts()[0], 'He lights it.');

    // The reader stands in the first chapter: the character is met, and what comes later is kept from it.
    await call('PUT', `/books/${book.id}/position`, { place: { block: 'b3', char: 0 }, progress: 20, revision: 0 });
    assert.deepEqual((await call('GET', `/books/${book.id}/characters`)).json.characters.map(({ name }) => name), ['Lampman']);
    let system = '', seen = '';
    model.setResponses([
        context => { system = context.systemPrompt || JSON.stringify(context); return fauxAssistantMessage(fauxToolCall('bash', { command: 'cat books/*.txt' })); },
        context => { seen = context.messages.at(-1).content[0].text; return fauxAssistantMessage('Good evening.'); }
    ]);
    await call('POST', '/chats', { question: 'Hello', book: book.id, options: { ...writer, character: 'lampman' } });
    assert.match(system, /You are Lampman[\s\S]*He keeps the lamp|You are Lampman[\s\S]*He lights it/u);
    assert.doesNotMatch(system, /He sleeps/u);
    assert.match(seen, /1\.1 The lamp/u); assert.doesNotMatch(seen, /2\.5/u);

    model.setResponses([say('no drawing'), say('<svg viewBox="0 0 9 9"><g id="mouth-closed"/><g id="mouth-open"/><g id="eyes-closed"/></svg>')]);
    await call('POST', `/books/${book.id}/characters/lampman/portrait`, writer);
    assert.equal((await settled()).at(-1).state, 'failed');
    await call('POST', `/books/${book.id}/characters/lampman/portrait`, writer); await settled();
    const [person] = (await call('GET', `/books/${book.id}/characters`)).json.characters, drawn = await call('GET', `/characters/${person.id}/svg/talk`);
    assert.match(drawn.bytes.toString(), /<g display="none" id="mouth-closed"\/><g id="mouth-open"\/>/u);
    assert.match(drawn.headers.get('content-security-policy'), /sandbox/u);

    // An account that can paint makes real pictures: the first face goes along with the two that change it.
    assert.equal((await call('POST', `/books/${book.id}/characters/lampman/portrait`, { ...writer, style: 'image' })).status, 409);
    const sheet = createCanvas(300, 200), painted = [], runtime = await accounts.of(writer.provider);
    sheet.getContext('2d').fillRect(0, 0, 300, 200);
    const image = (await sheet.encode('webp')).toString('base64');
    accounts.providers[writer.provider].paints = true;
    runtime.complete = async (_, { messages }, { onPayload, onProviderStreamEvent }) => {
        painted.push({ content: messages.at(-1).content, before: JSON.stringify(messages.slice(0, -1)), tool: onPayload({}).tools[0] });
        onProviderStreamEvent({ type: 'response.output_item.done', item: { type: 'image_generation_call', ...(painted.length === 5 ? { error: { code: 'moderation_blocked' } } : { result: image }) } });
        return { content: [], stopReason: 'stop' };
    };
    await call('POST', `/books/${book.id}/characters/lampman/portrait`, { ...writer, style: 'image' }); await settled();
    assert.deepEqual(painted.map(({ content }) => content.length), [1, 2, 2]);
    const blink = await call('GET', `/characters/${person.id}/image/blink`), { width, height } = await loadImage(blink.bytes);
    assert.deepEqual([blink.headers.get('content-type'), width, height], ['image/webp', 200, 200]);
    assert.deepEqual(Object.keys((await call('GET', `/books/${book.id}/characters`)).json.characters[0].art).sort(), ['image', 'svg']);
    await call('POST', `/books/${book.id}/wiki/pictures/lampman`, writer); await settled();
    assert.equal(painted.at(-1).tool.size, '1024x1536', 'a person stands upright');
    assert.equal((await loadImage((await call('GET', `/books/${book.id}/wiki/pictures/lampman`)).bytes)).width, 300);
    await call('POST', `/books/${book.id}/wiki/pictures/lampman`, writer);
    assert.match((await settled()).at(-1).error, /reddetti|refused/u);

    // Whatever was asked stands in the list of calls: the reading, the chat with a character, the drawings, the one that was refused.
    const { calls } = (await call('GET', '/calls')).json, of = kind => calls.filter(entry => entry.kind === kind);
    assert.deepEqual(['read', 'chat', 'portrait', 'picture'].filter(kind => !of(kind).length), []);
    assert.deepEqual([of('chat').length, of('chat')[0].turns, of('chat')[0].status], [1, undefined, 'done']);
    assert.ok(of('picture').some(({ status }) => status === 'failed'));
    assert.ok(of('read').every(({ label, bookId, status }) => label && bookId === book.id && status === 'done'), JSON.stringify(of('read')));
    const talk = (await call('GET', `/calls/${of('chat')[0].id}`)).bytes.toString();
    assert.match(talk, /Good evening/u); assert.match(talk, /cat books/u);
    // The reader does not like a picture and says so in its session: the one that is there is changed, in the same call.
    const wish = ({ style: wanted, words }) => call('POST', `/calls/${of('portrait').find(({ style, status }) => style === wanted && status === 'done').id}/ask`, { text: words });
    const before = painted.length, begun = await wish({ style: 'image', words: 'Give the lamp a blue light' });
    assert.equal(begun.status, 202);
    const ended = async id => { for (let i = 0; i < 100; i += 1) { const found = (await call('GET', '/calls')).json.calls.find(entry => entry.id === id); if (found.status !== 'running') return found; await new Promise(done => setTimeout(done, 20)); } };
    assert.equal((await ended(begun.json.id)).status, 'done');
    assert.deepEqual(painted.slice(before).map(({ content }) => content.length), [2, 2, 2], 'the first of the three starts from the picture that is there');
    assert.match(painted[before].content[0].text, /blue light/u);
    assert.match(painted[before].before, /Draw one square picture/u, 'what was said before goes along');
    assert.equal(fs.readdirSync(accounts.calls.folder).filter(name => name.startsWith(begun.json.id + '-')).length, 6, 'the pictures of before stay beside their session');
    let heard = '';
    model.setResponses([context => { heard = JSON.stringify(context.messages); return say('<svg viewBox="0 0 9 9"><g id="mouth-closed"/><g id="mouth-open"/><g id="eyes-closed"/><circle r="1"/></svg>')(context); }]);
    assert.equal((await ended((await wish({ style: 'svg', words: 'A round lamp' })).json.id)).status, 'done');
    assert.match(heard, /Draw the portrait[\s\S]*A round lamp/u);
    assert.match((await call('GET', `/characters/${person.id}/svg/idle`)).bytes.toString(), /circle/u);
});

test('what models have been seen to get wrong does no harm', () => {
    // A word instead of a number, and a pair that lost its tag.
    const { entries } = readEntries('@entry Edda\nkeeper | light [2]\nShe waits [before]. [2]\n@end', { lines: LINES, from: 1, to: 5 });
    assert.deepEqual(entries[0].facts.map(({ text }) => text), ['She waits.']);
    const many = Array.from({ length: 800 }, (_, i) => `line ${i + 1}`), read = text => readEntries(`@entry Edda\n${text}\n@end`, { lines: many, from: 1, to: 800 }).entries[0].facts[0].line;
    assert.deepEqual([read('A. [758–60]'), read('B. [44, 154-56]'), read('C. [599–601]')], [758, 154, 599], 'a range may leave out the digits that stay the same');
});

test('one reading gives notes for the map as well, and names that were missed are found by their capitals', () => {
    const { notes, themes, topics, noteTies, entries } = readEntries('@kind nonfiction\n@map\n@note Wick | tool\nIt has to be minded. [3]\n@note Sea | place\nTobias comes from it. [5]\n@tie threatens | Sea | Wick\nWater puts it out.\n@theme Care\nShe watches. [2]\n@index Minding the wick | Edda [3]\n@wiki\n@topic People\n@entry Edda\nShe is tall. [2]\n@end', { lines: LINES, from: 1, to: 5 });
    assert.deepEqual([notes.map(({ title, kind, line }) => [title, kind, line]), themes.map(({ title, line }) => [title, line]), topics, noteTies, entries.map(({ title }) => title)],
        [[['Wick', 'tool', 3], ['Sea', 'place', 5]], [['Care', 2]], [{ title: 'Minding the wick', article: 'Edda', line: 3 }], [{ relation: 'threatens', from: 'Sea', other: 'Wick', why: 'Water puts it out.' }], ['Edda']]);
    const text = Array.from({ length: 6 }, () => 'then the old man saw Snape and Harry near the lake, and Rose picked a rose, a rose and a rose for them all.').join('\n');
    assert.deepEqual(missedNames(text, [{ title: 'Harry Potter', names: [] }]), [['Snape', 6]]);
    assert.deepEqual(missedNames(Array.from({ length: 9 }, () => 'dann sah der Mann den Hund und das Haus an der Strasse mit dem Garten.').join('\n'), []), [], 'in German every noun has a capital');
});

test('an entry of a series is one page that is there for whom has met it', () => {
    const source = (number, book, at) => ({ number, book, at }), page = { book: 'one', covers: ['one', 'two'], body: '<p>x</p>', ties: [{ to: 'Late', relation: 'office', sources: [3] }], sources: [source(1, 'one', 0.2), source(2, 'two', 0.3), source(3, 'two', 0.9)] };
    const article = (at, more = {}) => ({ key: 'ministry', title: 'Ministry', topic: 'Places', facts: [{ text: 'A `fact`.', quote: 'q', at }], ties: [], page: null, ...more });
    const wiki = (book, progress, articles) => ({ book, title: book, kind: 'fiction', progress, articles }), open = (one, two, own = page) => entriesOf([wiki('one', one, [article(0.2, { page: own })]), wiki('two', two, [article(0.3), { ...article(0.5), key: 'late', title: 'Late' }])].map(wiki => ({ wiki, limit: limitOf(wiki) })));
    const read = result => [result.open.map(({ page: { sources }, isRead }) => sources.filter(({ number }) => isRead(number)).map(({ number }) => number)), result.hidden];
    assert.deepEqual(read(open(10, 0)), [[], 2], 'not met yet');
    assert.deepEqual([read(open(50, 0)), read(open(100, 40)), read(open(100, 100))], [[[[1]], 1], [[[1, 2]], 1], [[[1, 2, 3], [1]], 0]]);
    assert.deepEqual([open(100, 40).open[0].ties, open(100, 100).open[0].ties.length, open(100, 100).unwritten], [[], 1, 1]);
    // What no page covers yet is told by the notes of the reading.
    const [{ page: { body }, missing, written }] = open(100, 100, { ...page, covers: ['one'] }).open;
    assert.deepEqual([body, missing.map(({ wiki: { book } }) => book), written], ['<p>x</p><section><h2>two</h2><div data-from="4">A <code>fact</code>.</div></section>', ['two'], true]);
});

test('the pages an entry had in each volume become one', () => {
    const page = (text, more) => ({ type: 'boy', group: 'People', language: 'English', card: [{ label: 'Hair', value: 'black', refs: [0] }], lead: [{ text, refs: [0] }], sections: [{ title: 'School', paragraphs: [{ text: 'He <learns>.', refs: [1] }] }], links: [{ to: 'Ron', relation: 'friend', refs: [1] }], refs: [{ quote: 'a', pos: { page: 2 } }, { quote: 'b', pos: { page: 3 } }], ...more });
    const joined = joinPages([{ book: 'one', title: 'One', page: page('A boy.') }, { book: 'two', title: 'Two', page: page('Older.', { quote: { text: 'Hi', by: 'Ron', refs: [0] } }) }]);
    assert.deepEqual([joined.covers, joined.sources.map(({ number, book, section }) => [number, book, section]), joined.ties], [['one', 'two'], [[0, 'one', 1], [1, 'one', 2], [2, 'two', 1], [3, 'two', 2]], [{ to: 'Ron', relation: 'friend', sources: [3] }]]);
    assert.deepEqual(partsOf(joined.body).map(({ kind, text, sources }) => [kind, text, sources]), [['card', 'black', [0]], ['lead', 'A boy.', [0]], ['section', 'He <learns>.', [1]], ['section', 'Older.', [2]], ['quote', '“Hi”Ron', [2]], ['section', 'He <learns>.', [3]]]);
});

test('one page is made of all volumes in which a subject is spoken of, and names them', async t => {
    const { accounts, model } = await fauxAccounts(t), { call, store } = await startServer(t, { accounts }), writer = { provider: model.provider.id, model: 'm' }, books = [];
    for (const n of [1, 2]) books.push((await call('POST', `/books?name=Lamp ${n}.epub`, makeEpub({ title: `The Lamp ${n} - Part`, chapters: 1, paragraphs: 4 }))).json);
    const add = (book, title, fact) => { const { lastInsertRowid: wiki } = store.db.prepare("INSERT INTO wikis (book, kind, language, created) VALUES (?, 'fiction', 'English', 1)").run(book), { lastInsertRowid: article } = store.db.prepare("INSERT INTO wiki_articles (wiki, place, topic, title) VALUES (?, 0, 'Things', ?)").run(wiki, title); store.db.prepare("INSERT INTO wiki_facts (article, place, text, quote, section, char) VALUES (?, 0, ?, 'q', 0, 200)").run(article, fact); return Number(wiki); };
    const first = add(books[0].id, 'Rain', 'It rains.'); add(books[1].id, 'Lamp', 'It burns.');   // the first volume has no entry for the lamp
    let asked = '';
    model.setResponses([context => { asked = context.messages.at(-1).content[0].text; const numbers = [...asked.matchAll(/^\[(\d+)\]/gmu)].map(([, number]) => number); return fauxAssistantMessage(`@page 0\n@link near | Rain [${numbers[0]}]\n@body\n<p class="lead">A lamp.</p><h2>It burns</h2><p data-from="${numbers[0]},${numbers.at(-1)}">In both books it burns.</p>\n@end`); }]);
    await call('POST', `/books/${books[1].id}/wiki/pages`, { ...writer, subject: 'lamp' });
    for (;;) { const { json: [job] } = await call('GET', '/wiki-work'); if (job.state === 'done') break; assert.notEqual(job.state, 'failed', job.error); await new Promise(resolve => setTimeout(resolve, 30)); }
    assert.match(asked, /=== The Lamp 1 - Part ===[\s\S]*=== The Lamp 2 - Part ===/u);
    const { json } = await call('GET', `/wikis/${first}`), { page } = json.articles.find(({ key }) => key === 'lamp');
    assert.deepEqual([page.covers, new Set(page.sources.map(({ book }) => book))], [books.map(({ id }) => id), new Set(books.map(({ id }) => id))], 'it stands with the first volume that speaks of it');
});
