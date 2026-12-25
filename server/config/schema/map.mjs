// Reading notes (attached to a book's wiki) and the library map tables.
// Every table holds flat rows with primary keys and no redundant copies, so the chat model's `sql` tool can inspect and edit them.
// Snapshots live as whole JSON blobs in `map_versions`.
export const NOTES = `
CREATE TABLE IF NOT EXISTS book_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wiki INTEGER NOT NULL REFERENCES wikis(id) ON DELETE CASCADE, place INTEGER NOT NULL, title TEXT NOT NULL, kind TEXT, text TEXT NOT NULL, quote TEXT NOT NULL,
  section INTEGER NOT NULL, char INTEGER NOT NULL DEFAULT 0, article INTEGER REFERENCES wiki_articles(id) ON DELETE SET NULL);
CREATE INDEX IF NOT EXISTS notes_of_wiki ON book_notes (wiki, place);
CREATE TABLE IF NOT EXISTS book_note_ties (
  id INTEGER PRIMARY KEY AUTOINCREMENT, note INTEGER NOT NULL REFERENCES book_notes(id) ON DELETE CASCADE, other INTEGER NOT NULL REFERENCES book_notes(id) ON DELETE CASCADE, relation TEXT NOT NULL, why TEXT,
  UNIQUE (note, other, relation));
CREATE TABLE IF NOT EXISTS book_themes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wiki INTEGER NOT NULL REFERENCES wikis(id) ON DELETE CASCADE, place INTEGER NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, quote TEXT NOT NULL,
  section INTEGER NOT NULL, char INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS book_topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wiki INTEGER NOT NULL REFERENCES wikis(id) ON DELETE CASCADE, place INTEGER NOT NULL, title TEXT NOT NULL, article TEXT, section INTEGER NOT NULL, char INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS map_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  language TEXT NOT NULL DEFAULT 'Türkçe',
  context_mode TEXT NOT NULL DEFAULT 'stateless' CHECK (context_mode IN ('stateless', 'auto-compact')),
  provider TEXT,
  model TEXT,
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'running', 'ready', 'paused', 'failed')),
  message TEXT,
  limited INTEGER NOT NULL DEFAULT 0,
  created INTEGER,
  started INTEGER,
  calls INTEGER NOT NULL DEFAULT 0,
  progress TEXT,
  update_stats TEXT);

CREATE TABLE IF NOT EXISTS map_books (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  wiki_id INTEGER REFERENCES wikis(id) ON DELETE SET NULL,
  kind TEXT CHECK (kind IN ('fiction', 'nonfiction', 'unknown')),
  course TEXT,
  auto_course TEXT,
  duplicate_of TEXT,
  reused_wiki INTEGER NOT NULL DEFAULT 0,
  parts INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  read INTEGER NOT NULL DEFAULT 0,
  total_pages INTEGER,
  unfinished INTEGER NOT NULL DEFAULT 0,
  blank TEXT,
  reviewed_by TEXT,
  content_sig TEXT,
  wiki_sig TEXT,
  file_meta TEXT,
  file_sha256 TEXT,
  language TEXT);

CREATE TABLE IF NOT EXISTS map_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  position INTEGER NOT NULL,
  title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS map_group_books (
  grp INTEGER NOT NULL REFERENCES map_groups(id) ON DELETE CASCADE,
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  PRIMARY KEY (grp, book));

CREATE TABLE IF NOT EXISTS map_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  position INTEGER NOT NULL,
  title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS map_section_books (
  section INTEGER NOT NULL REFERENCES map_sections(id) ON DELETE CASCADE,
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  PRIMARY KEY (section, book));

CREATE TABLE IF NOT EXISTS map_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  position INTEGER NOT NULL,
  name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS map_series_books (
  series INTEGER NOT NULL REFERENCES map_series(id) ON DELETE CASCADE,
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (series, book));

CREATE TABLE IF NOT EXISTS map_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  from_note INTEGER REFERENCES book_notes(id) ON DELETE CASCADE,
  from_article INTEGER REFERENCES wiki_articles(id) ON DELETE CASCADE,
  to_book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  to_note INTEGER REFERENCES book_notes(id) ON DELETE CASCADE,
  to_article INTEGER REFERENCES wiki_articles(id) ON DELETE CASCADE,
  relation TEXT,
  why TEXT NOT NULL DEFAULT '',
  edition_match INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS map_links_from_book ON map_links (from_book);
CREATE INDEX IF NOT EXISTS map_links_to_book ON map_links (to_book);

CREATE TABLE IF NOT EXISTS map_themes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS map_theme_refs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  theme INTEGER NOT NULL REFERENCES map_themes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  note INTEGER REFERENCES book_notes(id) ON DELETE CASCADE,
  article INTEGER REFERENCES wiki_articles(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS map_theme_refs_theme ON map_theme_refs (theme, position);

CREATE TABLE IF NOT EXISTS map_topic_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  is_general INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS map_topic_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grp INTEGER NOT NULL REFERENCES map_topic_groups(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  source TEXT,
  article INTEGER REFERENCES wiki_articles(id) ON DELETE SET NULL);
CREATE INDEX IF NOT EXISTS map_topic_items_grp ON map_topic_items (grp, position);

CREATE TABLE IF NOT EXISTS map_editions (
  book_a TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  book_b TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  same_work INTEGER NOT NULL,
  PRIMARY KEY (book_a, book_b));

CREATE TABLE IF NOT EXISTS map_versions (
  id TEXT PRIMARY KEY,
  created INTEGER NOT NULL,
  meta TEXT NOT NULL,
  graph TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS map_versions_created ON map_versions (created DESC, id DESC);

CREATE TABLE IF NOT EXISTS map_kinds (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fiction', 'nonfiction', 'unknown')));

CREATE TABLE IF NOT EXISTS map_cache (
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  data TEXT NOT NULL,
  reviewed_by TEXT,
  PRIMARY KEY (book, digest));`;
