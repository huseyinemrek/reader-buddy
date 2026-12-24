// What the reading of a book notes for the map of the library, beside its wiki: notes with their ties, threads and, for a book
// that teaches, an index of its topics. They belong to one wiki, and go with it.
export const NOTES = `
CREATE TABLE IF NOT EXISTS book_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wiki INTEGER NOT NULL REFERENCES wikis(id) ON DELETE CASCADE, place INTEGER NOT NULL, title TEXT NOT NULL, kind TEXT, text TEXT NOT NULL, quote TEXT NOT NULL,
  section INTEGER NOT NULL, char INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notes_of_wiki ON book_notes (wiki, place);
CREATE TABLE IF NOT EXISTS book_note_ties (
  id INTEGER PRIMARY KEY AUTOINCREMENT, note INTEGER NOT NULL REFERENCES book_notes(id) ON DELETE CASCADE, other INTEGER NOT NULL REFERENCES book_notes(id) ON DELETE CASCADE, relation TEXT NOT NULL, why TEXT,
  UNIQUE (note, other, relation));
CREATE TABLE IF NOT EXISTS book_themes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wiki INTEGER NOT NULL REFERENCES wikis(id) ON DELETE CASCADE, place INTEGER NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, quote TEXT NOT NULL,
  section INTEGER NOT NULL, char INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS book_topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wiki INTEGER NOT NULL REFERENCES wikis(id) ON DELETE CASCADE, place INTEGER NOT NULL, title TEXT NOT NULL, article TEXT, section INTEGER NOT NULL, char INTEGER NOT NULL DEFAULT 0);`;
