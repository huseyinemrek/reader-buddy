// The tables of the wikis and the characters: plain columns, so that the model of the chat can read and mend them with SQL.
// `wikis.read_to` is the line up to which the book has been read, while it is not read to its end.
// A page that runs through several volumes stands with the first of them: `covers` lists the volumes, and each source names its book.
// A place in a book is `section` (its page or chapter, counted from 0) and `char` within it, as in the notes.
export const WIKI = `
CREATE TABLE IF NOT EXISTS wikis (
  id INTEGER PRIMARY KEY AUTOINCREMENT, book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, current INTEGER NOT NULL DEFAULT 1, kind TEXT NOT NULL CHECK (kind IN ('fiction', 'nonfiction')),
  language TEXT NOT NULL, model TEXT, created INTEGER NOT NULL, read_to INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS current_wiki ON wikis (book) WHERE current;
CREATE TABLE IF NOT EXISTS wiki_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wiki INTEGER NOT NULL REFERENCES wikis(id) ON DELETE CASCADE, place INTEGER NOT NULL, topic TEXT NOT NULL, title TEXT NOT NULL,
  character TEXT CHECK (character IN ('male', 'female', 'other')), names TEXT);
CREATE INDEX IF NOT EXISTS articles_of_wiki ON wiki_articles (wiki, place);
CREATE TABLE IF NOT EXISTS wiki_facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, article INTEGER NOT NULL REFERENCES wiki_articles(id) ON DELETE CASCADE, place INTEGER NOT NULL, text TEXT NOT NULL, quote TEXT NOT NULL,
  section INTEGER NOT NULL, char INTEGER NOT NULL DEFAULT 0, looks TEXT, manner TEXT);
CREATE INDEX IF NOT EXISTS facts_of_article ON wiki_facts (article, place);
CREATE TABLE IF NOT EXISTS wiki_ties (
  id INTEGER PRIMARY KEY AUTOINCREMENT, article INTEGER NOT NULL REFERENCES wiki_articles(id) ON DELETE CASCADE, other INTEGER NOT NULL REFERENCES wiki_articles(id) ON DELETE CASCADE,
  relation TEXT NOT NULL, section INTEGER NOT NULL, char INTEGER NOT NULL DEFAULT 0, UNIQUE (article, other, relation));
CREATE TABLE IF NOT EXISTS wiki_remarks (id INTEGER PRIMARY KEY AUTOINCREMENT, wiki INTEGER NOT NULL REFERENCES wikis(id) ON DELETE CASCADE, text TEXT NOT NULL, answer TEXT, turn TEXT, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS wiki_pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, subject TEXT NOT NULL, title TEXT NOT NULL, type TEXT, topic TEXT, continues TEXT,
  author TEXT, year TEXT, language TEXT NOT NULL, written INTEGER NOT NULL, covers TEXT, UNIQUE (book, subject));
CREATE TABLE IF NOT EXISTS wiki_page_parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, page INTEGER NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE, place INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('quote', 'lead', 'card', 'section', 'link', 'picture')), heading TEXT, about TEXT, text TEXT NOT NULL, outside INTEGER NOT NULL DEFAULT 0, sources TEXT NOT NULL DEFAULT '[]');
CREATE INDEX IF NOT EXISTS parts_of_page ON wiki_page_parts (page, place);
CREATE TABLE IF NOT EXISTS wiki_page_sources (
  page INTEGER NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE, number INTEGER NOT NULL, book TEXT, quote TEXT NOT NULL, section INTEGER NOT NULL, char INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (page, number));
CREATE TABLE IF NOT EXISTS wiki_pictures (
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, subject TEXT NOT NULL, type TEXT NOT NULL, image BLOB NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (book, subject));
CREATE TABLE IF NOT EXISTS characters (id TEXT PRIMARY KEY, series TEXT NOT NULL, name TEXT NOT NULL, gender TEXT, voice TEXT, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS character_pictures (
  character TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE, style TEXT NOT NULL, type TEXT NOT NULL, idle BLOB NOT NULL, talk BLOB NOT NULL, blink BLOB NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (character, style));`;
