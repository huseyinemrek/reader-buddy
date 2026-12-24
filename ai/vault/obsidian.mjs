// Builds the Obsidian Markdown vault on demand in memory from books, notes, wikis, and map graph (no disk duplicate).
import path from 'node:path';
import { Refusal, say } from '../../server/http.mjs';
import { fold } from '../../reader-core/fold.js';
import { defaultGraphJson, extractWikilinks, frontmatter, parseFrontmatter, shortHash, slugify, wikilink, zipEntries } from './markdown.mjs';

export { defaultGraphJson, extractWikilinks, parseFrontmatter, slugify };

function readWikiData(store) {
    const db = store.db, entries = [], seenTitles = new Set();
    const wikis = db.prepare('SELECT wikis.*, books.title AS book_title, books.format FROM wikis JOIN books ON books.id = wikis.book WHERE wikis.current = 1').all();
    const articlesStmt = db.prepare('SELECT * FROM wiki_articles WHERE wiki = ? ORDER BY place');
    const factsStmt = db.prepare('SELECT * FROM wiki_facts WHERE article = ? ORDER BY place');
    for (const wiki of wikis) {
        articlesStmt.all(wiki.id).forEach((article, index) => {
            const facts = factsStmt.all(article.id);
            seenTitles.add(`${wiki.book}\0${fold(article.title)}`);
            entries.push({
                id: `wiki:${wiki.id}:${article.id}`, wikiId: wiki.id, articleIndex: index, bookId: wiki.book, bookTitle: wiki.book_title,
                title: article.title, category: article.topic, kind: wiki.kind, page: wiki.format === 'pdf' && facts[0] ? facts[0].section + 1 : null,
                paragraphs: facts.map(f => ({ text: f.text, quote: f.quote, section: f.section, pdf: wiki.format === 'pdf' }))
            });
        });
    }
    const pages = db.prepare('SELECT wiki_pages.*, books.title AS book_title, books.format FROM wiki_pages JOIN books ON books.id = wiki_pages.book').all();
    const partsStmt = db.prepare("SELECT * FROM wiki_page_parts WHERE page = ? AND kind IN ('lead', 'section', 'quote') ORDER BY place");
    for (const page of pages) {
        if (seenTitles.has(`${page.book}\0${fold(page.title)}`)) continue;
        const parts = partsStmt.all(page.id);
        entries.push({
            id: `page:${page.id}`, wikiId: `page:${page.book}`, articleIndex: entries.length, bookId: page.book, bookTitle: page.book_title,
            title: page.title, category: page.topic || page.type || null, kind: null, page: null,
            paragraphs: parts.map(p => ({ text: p.heading ? `**${p.heading}**\n\n${p.text}` : p.text, quote: '' }))
        });
    }
    return entries;
}

const matchesWiki = (side, w) => Boolean(side && ((side.wikiEntryId && side.wikiEntryId === w.id) || (side.wikiId != null && side.wikiId === w.wikiId && side.articleIndex === w.articleIndex)));

/** Builds the virtual Obsidian Markdown files directly from the library store and optional map graph. */
export function buildVault({ store, graph = null, language = 'tr' } = {}) {
    const t = (key, params) => say(language, key, params);
    const books = store ? store.books() : [], notes = store ? store.notes() : [];
    const activeGraph = graph ?? (store ? store.setting('map', null) : null);
    const wikiEntries = store ? readWikiData(store) : [];
    const docs = Array.isArray(activeGraph?.documents) && activeGraph.documents.length
        ? activeGraph.documents
        : books.map(b => ({ id: b.id, title: b.title, pdf: b.format === 'pdf', kind: b.kind, shelf: b.shelf, read: Math.round(b.progress || 0), total: 100, notes: [] }));
    const groups = Array.isArray(activeGraph?.groups) ? activeGraph.groups : [];
    const links = Array.isArray(activeGraph?.links) ? activeGraph.links : [];
    const groupByIdx = new Map();
    for (const g of groups) for (const idx of g.books || []) groupByIdx.set(idx, g.title);

    const bookStems = new Map(), bookDocs = new Map(), wikiStems = new Map(), wikiById = new Map(), wikisByBook = new Map(), notesByBook = new Map(), files = new Map();
    for (const doc of docs) { bookStems.set(doc.id, `books/${slugify(doc.title, 44, 'book')}--${shortHash(doc.id)}`); bookDocs.set(doc.id, doc); }
    for (const w of wikiEntries) {
        const key = `${w.wikiId}:${w.articleIndex}`;
        wikiStems.set(key, `wiki/${slugify(w.title, 44, 'wiki')}--${shortHash(key)}`);
        wikiById.set(w.id, w);
        (wikisByBook.get(w.bookId) || wikisByBook.set(w.bookId, []).get(w.bookId)).push(w);
    }
    for (const n of notes) (notesByBook.get(n.book) || notesByBook.set(n.book, []).get(n.book)).push(n);

    const resolveSide = side => {
        if (!side) return null;
        const entry = side.wikiEntryId ? wikiById.get(side.wikiEntryId) : null;
        if (entry) return { stem: wikiStems.get(`${entry.wikiId}:${entry.articleIndex}`), label: side.wikiTitle || entry.title };
        if (side.wikiId != null && side.articleIndex != null) {
            const stem = wikiStems.get(`${side.wikiId}:${side.articleIndex}`);
            if (stem) return { stem, label: side.wikiTitle || t('vault.wikiEntry') };
        }
        const doc = docs[side.book];
        if (!doc) return null;
        const noteTitle = side.note != null ? doc.notes?.[side.note]?.title : null;
        return { stem: bookStems.get(doc.id), label: noteTitle ? `${doc.title} · ${noteTitle}` : doc.title };
    };
    const pushLink = (lines, side, link) => {
        const target = resolveSide(side);
        if (target) lines.push(`- ${wikilink(target.stem, target.label)}${link.relation ? ` (**${link.relation}**)` : ''}: ${link.why}`);
    };

    docs.forEach((doc, idx) => {
        const stem = bookStems.get(doc.id), group = groupByIdx.get(idx) || null;
        const bookWikis = wikisByBook.get(doc.id) || [], bookNotes = notesByBook.get(doc.id) || [];
        const tags = ['book', ...(group ? [slugify(group, 32)] : []), ...(doc.shelf ? [slugify(doc.shelf, 32)] : [])];
        const lines = [frontmatter({ type: 'book', book_id: doc.id, title: doc.title, group, kind: doc.kind || null, shelf: doc.shelf || null, read: doc.read ?? 0, total: doc.total ?? 0, tags }), '', `# ${doc.title}`, ''];
        lines.push([group ? t('vault.clusterLabel', { name: group }) : null, doc.read ? t(doc.pdf ? 'vault.reviewedPages' : 'vault.reviewedChapters', { read: doc.read, total: doc.total }) : t('vault.titleOnly')].filter(Boolean).join(' · '), '');

        const bookLinks = links.filter(l => l.from?.book === idx || l.to?.book === idx);
        if (bookLinks.length) {
            lines.push(`## ${t('vault.linksHeading')}`, '');
            for (const link of bookLinks) pushLink(lines, link.from?.book === idx ? link.to : link.from, link);
            lines.push('');
        }
        if (bookWikis.length) {
            lines.push(`## ${t('vault.wikiHeading')}`, '');
            for (const w of bookWikis) lines.push(`- ${wikilink(wikiStems.get(`${w.wikiId}:${w.articleIndex}`), w.title)}${w.page ? ` (${t('vault.pageShort', { page: w.page })})` : ''}${w.category ? ` · ${w.category}` : ''}`);
            lines.push('');
        }
        const concepts = (doc.notes || []).filter(n => !n.exercise);
        if (concepts.length) {
            lines.push(`## ${t('vault.conceptsHeading')}`, '');
            for (const c of concepts) { lines.push(`### ${c.title}`, '', c.text, ''); if (c.quote) lines.push(`> ${c.quote}`, ''); }
        }
        if (bookNotes.length) {
            lines.push(`## ${t('vault.notesHeading')}`, '');
            for (const n of bookNotes) { if (n.quote) lines.push(`> ${n.quote}`, ''); if (n.text) lines.push(n.text, ''); }
        }
        files.set(`${stem}.md`, `${lines.join('\n').trimEnd()}\n`);
    });

    for (const w of wikiEntries) {
        const stem = wikiStems.get(`${w.wikiId}:${w.articleIndex}`);
        const tags = ['wiki', ...(w.kind ? [slugify(w.kind, 24)] : []), ...(w.category ? [slugify(w.category, 32)] : [])];
        const lines = [frontmatter({ type: 'wiki', wiki_id: w.wikiId, article_index: w.articleIndex, book_id: w.bookId, book_title: w.bookTitle, category: w.category || undefined, kind: w.kind || undefined, page: w.page ?? undefined, tags }), '', `# ${w.title}`, ''];
        const sourceLink = bookStems.has(w.bookId) ? `${t('vault.sourceLabel')}: ${wikilink(bookStems.get(w.bookId), bookDocs.get(w.bookId)?.title || w.bookTitle)}` : `${t('vault.sourceLabel')}: ${w.bookTitle}`;
        lines.push([sourceLink, w.category, w.page ? t('vault.pageLabel', { page: w.page }) : null].filter(Boolean).join(' · '), '');
        for (const p of w.paragraphs || []) {
            if (p.text) lines.push(p.text, '');
            if (p.quote) lines.push(`> ${p.quote}${p.section != null ? ` — *${t(p.pdf ? 'vault.pageLabel' : 'vault.chapterLabel', { [p.pdf ? 'page' : 'chapter']: p.section + 1 })}*` : ''}`, '');
        }
        const related = links.filter(l => matchesWiki(l.from, w) || matchesWiki(l.to, w));
        if (related.length) {
            lines.push(`## ${t('vault.mapLinksHeading')}`, '');
            for (const link of related) pushLink(lines, matchesWiki(link.from, w) ? link.to : link.from, link);
            lines.push('');
        }
        files.set(`${stem}.md`, `${lines.join('\n').trimEnd()}\n`);
    }

    if (docs.length || wikiEntries.length || links.length) {
        const idx = [frontmatter({ type: 'index', books: docs.length, wiki_entries: wikiEntries.length, notes: notes.length, links: links.length }), '', `# ${t('vault.indexTitle')}`, '', t('vault.indexSummary', { books: docs.length, wikis: wikiEntries.length, notes: notes.length, links: links.length }), ''];
        if (groups.length) {
            idx.push(`## ${t('vault.clustersHeading')}`, '');
            for (const g of groups) {
                idx.push(`### ${g.title}`, '');
                for (const i of g.books || []) {
                    const doc = docs[i]; if (!doc) continue;
                    const wc = (wikisByBook.get(doc.id) || []).length, nc = (doc.notes || []).filter(n => !n.exercise).length;
                    const badge = [nc ? t('vault.conceptCount', { count: nc }) : null, wc ? t('vault.wikiCount', { count: wc }) : null].filter(Boolean).join(', ');
                    idx.push(`- ${wikilink(bookStems.get(doc.id), doc.title)}${badge ? ` (${badge})` : ''}`);
                }
                idx.push('');
            }
        } else if (docs.length) idx.push(`## ${t('vault.booksHeading')}`, '', ...docs.map(d => `- ${wikilink(bookStems.get(d.id), d.title)}`), '');
        if (links.length) {
            idx.push(`## ${t('vault.crossLinksHeading')}`, '');
            for (const link of links) {
                const a = resolveSide(link.from), b = resolveSide(link.to);
                if (a && b) idx.push(`- ${wikilink(a.stem, a.label)}${link.relation ? ` — *${link.relation}* — ` : ' ↔ '}${wikilink(b.stem, b.label)}: ${link.why}`);
            }
            idx.push('');
        }
        files.set('_index.md', `${idx.join('\n').trimEnd()}\n`);
    }
    return { files, bookFiles: docs.length, wikiFiles: wikiEntries.length, noteCount: notes.length, hasIndex: files.has('_index.md') };
}

/** Builds an undirected/directed link graph directly from the in-memory Markdown files Map. */
export function readVaultGraph(files) {
    const nodes = [], byExact = new Map(), bySoft = new Map(), ambiguous = new Set(), rawLinks = new Map();
    const putSoft = (key, node) => {
        const k = key.toLowerCase();
        if (ambiguous.has(k)) return;
        if (bySoft.has(k) && bySoft.get(k) !== node) { bySoft.delete(k); ambiguous.add(k); return; }
        bySoft.set(k, node);
    };
    for (const [rel, content] of [...files.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (!rel.endsWith('.md') || rel === '_log.md') continue;
        const { data, body } = parseFrontmatter(content), stem = rel.replace(/\.md$/iu, ''), base = path.posix.basename(stem);
        const node = {
            path: rel, stem, title: String(data.title || /^#\s+(.+)$/mu.exec(body)?.[1]?.trim() || base),
            type: data.type || (rel.startsWith('books/') ? 'book' : rel.startsWith('wiki/') ? 'wiki' : 'note'),
            bookId: data.book_id || null, wikiId: data.wiki_id || null, articleIndex: Number.isInteger(data.article_index) ? data.article_index : null,
            category: data.category || null, group: data.group || null, kind: data.kind || null,
            page: Number.isInteger(data.page) ? data.page : null, tags: Array.isArray(data.tags) ? data.tags : [], outlinks: [], backlinks: []
        };
        nodes.push(node);
        byExact.set(rel.toLowerCase(), node); byExact.set(stem.toLowerCase(), node);
        putSoft(base, node); if (node.title) putSoft(node.title, node);
        if (node.bookId && node.type === 'book') byExact.set(`book:${node.bookId}`.toLowerCase(), node);
        rawLinks.set(node.path, extractWikilinks(body));
    }
    const resolveNode = ref => {
        if (!ref) return null;
        const raw = String(ref).trim().replace(/\\/gu, '/').replace(/\.md$/iu, '').toLowerCase();
        return byExact.get(raw) || bySoft.get(raw) || bySoft.get(path.posix.basename(raw)) || null;
    };
    const edges = [], seenEdges = new Set();
    for (const node of nodes) for (const l of rawLinks.get(node.path) || []) {
        const target = resolveNode(l.target);
        if (!target || target.path === node.path) continue;
        const key = `${node.path}->${target.path}`;
        if (seenEdges.has(key)) continue;
        seenEdges.add(key); node.outlinks.push(target.path); target.backlinks.push(node.path); edges.push({ from: node.path, to: target.path });
    }
    const orphans = nodes.filter(n => n.path !== '_index.md' && !n.outlinks.length && !n.backlinks.length).map(n => n.path);
    const bfs = (start, visit) => {
        const seen = new Map([[start.path, 0]]), queue = [start];
        while (queue.length) {
            const cur = queue.shift(), depth = seen.get(cur.path);
            for (const nextPath of new Set([...cur.outlinks, ...cur.backlinks])) {
                if (seen.has(nextPath) || nextPath === '_index.md') continue;
                const next = byExact.get(nextPath.toLowerCase());
                if (!next) continue;
                seen.set(nextPath, depth + 1);
                if (visit(next, cur, depth + 1)) return next;
                queue.push(next);
            }
        }
        return null;
    };
    const neighbors = (ref, depth = 1) => {
        const start = resolveNode(ref); if (!start) return [];
        const maxDepth = Math.max(1, Math.min(3, Number(depth) || 1)), out = [];
        bfs(start, (next, _cur, d) => { if (d <= maxDepth) out.push({ depth: d, node: next }); return false; });
        return out;
    };
    const shortestPath = (fromRef, toRef) => {
        const start = resolveNode(fromRef), goal = resolveNode(toRef);
        if (!start || !goal) return null;
        if (start.path === goal.path) return [start.path];
        const prev = new Map([[start.path, null]]);
        const hit = bfs(start, (next, cur) => { prev.set(next.path, cur.path); return next.path === goal.path; });
        if (!hit) return null;
        const chain = []; for (let p = goal.path; p; p = prev.get(p)) chain.push(p);
        return chain.reverse();
    };
    return { nodes, edges, orphans, resolveNode, neighbors, shortestPath };
}

export function exportVaultZip(options) {
    const built = buildVault(options);
    if (!built.files.size) throw new Refusal(404, 'server.nothingToExport');
    return zipEntries([...[...built.files.entries()].map(([name, data]) => ({ name, data })), { name: '.obsidian/graph.json', data: defaultGraphJson() }]);
}

export function vaultSummary(options) {
    const { files, bookFiles, wikiFiles, noteCount, hasIndex } = buildVault(options);
    return { exists: files.size > 0, totalFiles: files.size, bookFiles, wikiFiles, noteCount, hasIndex };
}
