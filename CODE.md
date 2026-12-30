# Map of the code

Written by `node tools/code-map.mjs` from the first comment of every file. Do not edit it: change the comment and run the tool again; a test compares the two.

## document/

- `cli.mjs` node document/cli.mjs book.pdf out-folder [from] [to]: the document, its pictures and a page to look at.
- `convert.mjs` A PDF file as a document: every page is read once, here.
- `document.css` What a page read from a PDF looks like, in the reader and in the EPUB made of it.
- `epub.mjs` The document as an EPUB 3: one file per chapter of its contents, the pictures and the page numbers of the source.
- `flow.mjs` Reading order and alignment measured from a PDF's printed geometry (binary max-gap XY-cut + centre axis).
- `fonts.mjs` The fonts a PDF carries, as fonts a page can be set with.
- `geometry.mjs` Boxes are { x0, y0, x1, y1 } in page units with the origin at the top left.
- `html.mjs` The document as clean HTML: the same markup for the reader and the EPUB.
- `own.mjs` A page's own words, just as the PDF gives them: what is written, where, in what size and by which font.
- `pdf.mjs` PDF.js in Node: one place that opens a PDF and knows where the package keeps its fonts and decoders.
- `regions.mjs` What the parts of a page are, told from what the PDF itself holds: its lines, their sizes and fonts, the pictures and the drawn lines.
- `scan/build.mjs` From what the models say of a page's picture (reader.py) to the blocks of a document.
- `scan/cli.mjs` node document/scan/cli.mjs book.pdf out.pdf [--pages=1-3,7]: reads the pages of a PDF whole, with reader.py, into out.pdf.
- `scan/file.mjs` The PDF a reading is kept in: the pages as they were, their words behind the pictures so that any viewer finds them, and everything the models said (reader.py) attached, from which the document is built.
- `scan/formulas.py` Pictures of formulas as LaTeX: Pix2Text's encoder as it is published, its small decoder in torch, which remembers what it has read (the published one reads everything again for each letter).
- `scan/marks.py` What can be measured on the picture of a page: how its words are set, what is printed in one piece, and which of the regions the layout model proposes hold what is printed.
- `scan/reader.mjs` The process that looks at pages (reader.py): started once, asked page after page.
- `scan/reader.py` Reads whole page pictures: PP-OCR says what is written, where, and how sure it is; PP-DocLayout says what each region is; Pix2Text reads the formulas as LaTeX.
- `words.mjs` What a printed page has to select and to follow: its words where they stand, and its links.

## server/

- `app.mjs` The server: Express MVC wiring returning the same { server, auth, limits, libraryOf, store, close } contract.
- `config/env.mjs` Environment settings, filesystem paths, and security policies for the server.
- `config/schema/map.mjs` Reading notes (attached to a book's wiki) and the library map tables.
- `config/schema/wiki.mjs` The tables of the wikis and the characters: plain columns, so that the model of the chat can read and mend them with SQL. `wikis.read_to` is the line up to which the book has been read, while it is not read to its end.
- `controllers/admin.mjs` Administrator API controller: accounts, storage, books, access control, OCR queue, and Firebase users.
- `controllers/books.mjs` Books, shelves, library order, and cover uploads (both multipart/form-data via Multer and raw body).
- `controllers/calls.mjs` Background model calls: list, live NDJSON follow, and follow-up question.
- `controllers/chats.mjs` Chats, undo, and model accounts that answer in them.
- `controllers/compute.mjs` What the home computer asks for (worker/home.mjs): a book to read, its PDF, and a place to bring the finished one.
- `controllers/extension.mjs` Serves the browser extension, made for the address it is taken from.
- `controllers/files.mjs` The reader's own files: a folder's list, and a file to look at or to take along.
- `controllers/map.mjs` Express controller for the Library Map (Atlas): status, classification, build/update jobs, live model switch, snapshot versions, reading-mark persistence, and sandboxed visual generation.
- `controllers/marks.mjs` Notes and bookmarks.
- `controllers/ocr.mjs` Making the text of scanned PDFs and downloading original / OCR-enriched PDFs.
- `controllers/reading.mjs` Reading content, EPUB export, pages, figures, embedded book files, and reading positions.
- `controllers/speech.mjs` The voices that read aloud.
- `controllers/vault.mjs` Obsidian vault status, on-demand ZIP download, search mode toggle, and note search.
- `controllers/wiki.mjs` Wikis, wiki background work, pictures, and character voices/portraits.
- `http.mjs` What every address of the server needs: refusing in the reader's language, reading what was sent, and sending answers.
- `index.mjs` Starts the server with the settings of the environment.
- `middleware/auth.mjs` Sign-in, Firebase ID token verification, signed HttpOnly asset cookies, and Express auth middlewares.
- `middleware/error.mjs` Express error handling and 404/405 helpers matching the Refusal JSON format.
- `middleware/limits.mjs` Per-account rate limits, concurrency queues, and route limiter Express middleware.
- `middleware/security.mjs` Security headers, request abort signal, host/same-origin guards, and browser-extension CORS.
- `middleware/static.mjs` Static frontend serving: built Vite assets (/assets/* immutable), /document.css, and SPA index.html fallback.
- `middleware/upload.mjs` Streaming Multer storage for multipart book/cover uploads; non-multipart requests pass through as raw streams.
- `models/accounts.mjs` SQLite account records and UID validation shared by auth middleware and admin routes.
- `models/admin-users.mjs` Optional Firebase Authentication user management for /admin via firebase-admin.
- `models/files.mjs` All that a reader has, as folders and files to look through and take along.
- `models/library.mjs` One reader's library on disk: the files of the books, and what has been made of them.
- `models/map.mjs` Persistence layer for the library map: flat normalized SQL tables, snapshot versions, kind cache, and graph assembly.
- `models/quota.mjs` Disk usage measurement and per-account storage quotas.
- `models/store.mjs` The library on disk: one SQLite file and a folder of books.
- `models/wikis.mjs` The wikis in the database: entries with their facts, long pages, pictures.
- `routes/admin.mjs` Express router for administrator endpoints.
- `routes/books.mjs` Express router for books, shelves, library order, and covers.
- `routes/calls.mjs` Express router for background model calls.
- `routes/chats.mjs` Express router for chats, undo, and model accounts.
- `routes/compute.mjs` Express router of the home computer; it signs in with the secret both sides know, not with an account.
- `routes/extension.mjs` Express router for downloading the browser extension archive.
- `routes/files.mjs` Express router for the reader's own files.
- `routes/map.mjs` Express router for the Library Map (Atlas) endpoints.
- `routes/marks.mjs` Express router for notes and bookmarks.
- `routes/ocr.mjs` Express router for OCR jobs and original / OCR-enriched PDF downloads.
- `routes/reading.mjs` Express router for reading content, EPUB export, pages, figures, embedded files, and positions.
- `routes/speech.mjs` Express router for text-to-speech voices and synthesis.
- `routes/vault.mjs` Express router for the virtual Obsidian vault and search.
- `routes/wiki.mjs` Express router for wikis, wiki work queue, pictures, and characters.
- `services/converter.mjs` Heavy work with PDFs, in threads of its own so that the server always answers.
- `services/epub.mjs` What a reader needs of an EPUB: its chapters, contents, cover (including SVG), layout, direction and missing entries.
- `services/html-book.mjs` HTML, HTM, HTMLZ and ZIP books normalized to the exact shape of readEpub so the web reader uses one path.
- `services/import.mjs` Brings books, places, shelves and notes over from the old library.
- `services/import/map.mjs` Brings the saved library map, its version snapshots, and cached reading notes over from the legacy reader.db without rewriting content.
- `services/import/wikis.mjs` Brings the wikis, their pages and pictures, and the characters over from the old library, as they were written.
- `services/ocr.mjs` Text for PDFs that are only pictures of pages.
- `services/speech.mjs` The voices that read aloud: Microsoft Edge's, through msedge-tts.
- `services/zip.mjs` Reading a zip file (an EPUB, HTMLZ or ZIP book): its names, and one entry's bytes with zip-bomb and path guards.

## ai/

- `accounts.mjs` The reader's own accounts with the companies whose models answer.
- `box.mjs` One shell command of a model, in a process of its own (sandbox.mjs starts it with Node's permission model, so that it reaches the book texts, the sessions and the library's database and no other file). just-bash brings the commands: no program of this computer runs.
- `calls.mjs` Background model calls kept as Pi session files: live observation, and follow-up questions.
- `characters.mjs` Talking with the people of a book.
- `companion.mjs` The chats with a model: asks in a session of Pi, hands it the box, and keeps what was said in the library's database.
- `gemini-pro.mjs` Google AI Pro via `agy acp`: registered on Pi with registerNativeProvider so chat code stays unaware of ACP.
- `gemini-pro/auth.mjs` Google AI Pro (`agy`) identity, isolated environment, model metadata, and OAuth CLI login/status helpers.
- `gemini-pro/stream.mjs` Stream event sink, handoff context, prompt splitting, and model catalog parsing for Google AI Pro ACP turns.
- `gemini-pro/transport.mjs` ACP stdio JSON-RPC client, local loopback MCP tool bridge, permission gate, and 150 KB prompt splitting.
- `map/build.mjs` Orchestrates building or incrementally updating the library map from each book's single-read notes and wiki articles.
- `map/classify.mjs` Classifies library books into fiction, nonfiction, or unknown across three stages: catalog, opening sample, and optional web search.
- `map/editions.mjs` Same-work edition/translation alignment across books: verifies candidates, matches concepts in 40-item batches, and finds missing counterparts in the target book's text with verbatim quote verification.
- `map/prompts.mjs` Prompts for the library map: classification, cross-book synthesis, critique, series threads, edition alignment, and bespoke visual.
- `map/series.mjs` Follows each series in reading order using existing book notes and wiki entries, linking details across volumes.
- `map/synthesize.mjs` Full and incremental cross-book synthesis using tagged answers: clusters, context maps, courses, series, themes, links, and topic index.
- `map/visual.mjs` Generates a sandboxed single-file interactive HTML/SVG visual concept map from a spoiler-filtered graph subset.
- `painting.mjs` Real pictures, from the image tools of the ChatGPT and Google AI Pro accounts. `paint` gives `work` a painter, draw(prompt, { change, size }), which answers with the picture as an image file; `change` is a picture of before that it alters.
- `pi.mjs` Pi, loaded in one place, so that what it needs of Node is there first.
- `portraits.mjs` Pictures of an entry, and of a character with a speaking and a blinking face: painted by an account that can, else drawn as SVG.
- `prompt.mjs` What the model is told: once, who it is; with every question, where the reader is.
- `sandbox.mjs` The terminal a model works in: a shell over all of the reader's books and data, with the internet, and nothing else of this computer.
- `session.mjs` One conversation with a model through Pi.
- `telling.mjs` Work that goes on by itself and is told as it happens.
- `texts.mjs` The books as plain text files, one paragraph a line, for the model to search. [B3:45] is line 45 of B3.txt.
- `tool.mjs` The one tool a model has: a terminal over the reader's books and data (sandbox.mjs).
- `undo.mjs` Every row a model changes can be put back.
- `vault/markdown.mjs` Markdown frontmatter, wikilinks, slugification, Obsidian graph defaults, and ZIP packaging helpers.
- `vault/obsidian.mjs` Builds the Obsidian Markdown vault on demand in memory from books, notes, wikis, and map graph (no disk duplicate).
- `vault/qmd-resolve.mjs` Checks whether the optional @tobilu/qmd package is installed without loading its native runtime.
- `vault/qmd-worker.mjs` Isolated optional QMD worker process: exits after inactivity so model RAM is freed.
- `vault/search.mjs` SQLite vault word search (FTS5 with plain-SQLite fallback) and optional QMD hybrid search over virtual vault entries.
- `wiki/body.mjs` The inside of a wiki page as its author, the model, designed it: HTML with the numbers of the passages it draws on in `data-from`.
- `wiki/pages.mjs` Writes the long pages of a wiki.
- `wiki/reading.mjs` Reads a book once, stretch by stretch, for two purposes: the notes from which the map of the library is drawn, and the entries of its wiki.
- `wiki/tagged.mjs` Models answer in plain lines that begin with a tag (@entry …) and end with the numbers of the lines of the book they rest on ([45] or [45,47]).
- `wiki/work.mjs` The longer work on the wikis of one reader: reading a book, writing pages, putting something right, drawing.

## reader-core/

- `aloud.js` Reading aloud: from a word on, paragraph after paragraph, with the word and its paragraph marked and kept in view.
- `bridge.js` Shared runtime bridge connecting imperative reader-core modules to the React shell.
- `color-studio.js` Spacious color studio modal: saturation/hue canvas, HEX/HSB/RGB fields, 10 saved-color slots, and color scheme generator.
- `copy.js` Clean plain-text copy: equations become LaTeX, code line numbers drop, and soft hyphens disappear.
- `edge-aloud.js` Edge Read Aloud integration: starts Edge at the reader's place, keeps the page following it, and records position without mutating the book's DOM.
- `edge-speech.js` Asks Microsoft Edge's voices directly, from an Edge page or from the extension: other browsers are refused.
- `epub.js` An EPUB or HTML book's chapters as sanitized reader sections, built across frames without blocking the UI.
- `fold.js` Text as a search compares it: case, accents, ligatures, curly quotes, dashes and runs of white space make no difference.
- `formulas.js` Fit display math to the reader's column without changing the source formula or its LaTeX.
- `hands.js` Turning pages with the keyboard, the wheel and a finger/mouse drag, selection popup, and the hiding top bar.
- `kinds.js` Book kind rules shared by the browser and the server.
- `map/draw.js` Canvas 2D renderer for the library map network: glows, Path2D edge batches, nodes, labels, and tie pills.
- `map/filter.js` Pure spoiler filtering and series reading-position calculation for the library map.
- `map/graph.js` Graph model builder: node/edge entries, context map partitioning, cross-map jumps, and story-arc swimlanes.
- `map/interact.js` Interaction and camera controller for the library map canvas: pan, zoom, pinch, focus ring glides, keyboard nav, and clean teardown.
- `map/layout.js` Pure layout algorithms for the library map: ring slots, edition alignment, constellation (grid-accelerated), and reading flow.
- `map/links.js` What the ties of a map node say: both ends with their book, place and words, the relation, and why they are tied.
- `map/search.js` Ranked search across library map entries using shared text folding.
- `map/series.js` Shared series grouping and heading helpers for the library map.
- `map/ties.js` Strength calculations for edges and neighbor ordering in the library map.
- `model-options.js` Builds <optgroup>/<option> nodes for linked accounts; shared by reader-core chat and wiki.
- `note-card.js` One note card used inside the reader's notes modal; the /notes screen is rendered by React.
- `objects.js` Tables, images and equations that overflow a paged column, and a zoomable/pannable modal to inspect them.
- `ocr.js` Making the text of a PDF that is only pictures: what to read, how well, and how far it is.
- `order.js` How the library is put in order and filtered.
- `original.js` The pages of a PDF as they were printed, one under the other, at any size.
- `page-words.js` The words of a printed page, unseen over its picture, so that they can be selected and copied; and its links.
- `panels.js` The sidebars and modals of the reader: Contents (with Search), Settings, Notes, Bookmark, Page Jump, and Confirm.
- `position.js` Keeps the reader's place on the server.
- `reaches.js` How far the unseen words over a printed page or a picture reach, so that a selection drawn by hand follows the pointer.
- `reader.js` One open book: its chrome, its text, its source page, and what keeps them together.
- `search.js` Finding words in the open book: search box embedded in the Contents sidebar, and a floating find bar at top right.
- `sec-ms-gec.js` Sec-MS-GEC v2 token generator ported from edge-tts 7.3.1 (drm.py) for direct Edge Read Aloud requests.
- `settings.js` How books look on this device.
- `spoken.js` What a voice is given of a book: its sentences, without what only the eye reads, and where each letter of them stands.
- `text.js` Letters and ranges inside an element, counted over its text.
- `ui.js` The few DOM helpers every reader-core screen needs.
- `view.js` The text on the screen and the reader's place in it.
- `voice.js` The sound of a stretch of text with the moment of each word: { audio (base64 MP3), words: [[letter, milliseconds]] }.
- `wiki/body.css` What a wiki page looks like where its author says nothing else.
- `wiki/body.js` Shows the body of a wiki page, which a model wrote and designed: in a shadow tree of its own, so that its styles stay inside, with nothing that runs or loads anything, and only what the reader may already know.
- `wiki/concepts.js` The concept map of a wiki: one entry (or the whole book) in the middle, and around it what it is tied to most.
- `wiki/entry.js` One entry of a wiki on the screen: its page, the drawing and the button to talk that stand in it, and what it is tied to.
- `wiki/names.js` Names of wiki entries as they are compared.
- `wiki/parts.js` The body of a wiki page as plain words: for the characters, the vault, the concept map, and the check of what a model wrote.
- `wiki/shelf.js` What stands on the shelf of the wiki.
- `wiki/volumes.js` What a reader may see of the wikis of one book or of a whole series.
- `wiki/wiki.js` The wiki of a book, or of a whole series as one: choosing it, making it, how far it is shown, its entries and its concept map.
- `wiki/work.js` What runs in the background for the wikis: asked every few seconds while something does.

## frontend/

- `src/App.jsx` Application shell: auth gate, History router, shared reader-core bridge, Chat lifecycle, and global upload queue.
- `src/components/admin/AdminDashboard.jsx` Summary cards, accounts table, Firebase users table, and per-account books detail panel for /admin.
- `src/components/admin/AdminHeader.jsx` Header bar for the administrator console (/admin).
- `src/components/auth/SignInOverlay.jsx` Sign-in and account-creation form plus the full-screen Ink Reader auth overlay.
- `src/components/chat/AccountsPanel.jsx` The model accounts: connect one, choose between several, take one away.
- `src/components/chat/CallsView.jsx` Live call log turn viewer and follow-up question form for /calls.
- `src/components/chat/CharacterBar.jsx` Character switcher dropdown (Book Assistant or fiction wiki characters) and voice mute toggle.
- `src/components/chat/CharacterStage.jsx` Animated three-frame character portrait stage (idle/talk/blink) with style toggle, draw action, and voice picker.
- `src/components/chat/ChatComposer.jsx` Question input box with active quote preview chip, Enter-to-send, and privacy notice.
- `src/components/chat/ChatDrawer.jsx` The chat drawer; gives { opened, open, close, look, talk } to the bridge.
- `src/components/chat/ChatWorkspace.jsx` Chat tab workspace: slide-out history drawer, toolbar, character controls, message log, and composer.
- `src/components/chat/ContextPopover.jsx` Single compact button summarizing scope, spoiler mode, and passage; opens a popover to edit all three.
- `src/components/chat/FullnessMeter.jsx` How full a chat is for the chosen model, and the button that sums up its first part.
- `src/components/chat/HistoryDrawer.jsx` Slide-out chat history panel controlled by a side notch tab; takes zero space when closed.
- `src/components/chat/MessageLog.jsx` Message history list (memoized), isolated streaming message view, empty starters, and scroll-to-bottom button.
- `src/components/chat/MessageMarkdown.jsx` Pure React Markdown and KaTeX MathML renderer (never uses dangerouslySetInnerHTML).
- `src/components/chat/ModelMenu.jsx` Model picker popover menu with nested effort submenu backed by a hidden <select>.
- `src/components/chat/callsFormat.js` Pure formatting helpers for background model calls (/calls), free of JSX for direct Node test imports.
- `src/components/layout/ConfirmDialog.jsx` Reusable confirmation alertdialog with async action handling and toast error feedback.
- `src/components/layout/Contact.jsx` Where to write about the site, and where its code is.
- `src/components/layout/ExtensionDialog.jsx` Browser extension download and setup instructions dialog.
- `src/components/layout/GuideDialog.jsx` Quick-start guide dialog opened from the shared top navigation bar.
- `src/components/layout/Icon.jsx` SVG icon component backed by the shared reader-core PATHS map.
- `src/components/layout/LanguageSwitch.jsx` TR / EN language switcher button group.
- `src/components/layout/ModalDialog.jsx` Native <dialog> modal wrapper styled like reader-core's open() dialog.
- `src/components/layout/TopBar.jsx` Shared top navigation bar, theme picker, language switch, Guide and Extension dialogs.
- `src/components/library/BookCard.jsx` Book card, Android-style series folder card, series folder dialog, continue card, and empty library state.
- `src/components/library/BookEditDialog.jsx` Book metadata, cover, reading-list, download, reset, and delete dialog.
- `src/components/library/NoteActionDialog.jsx` Edit or delete dialog for a reader note on the /notes screen.
- `src/components/library/TextMenu.jsx` PDF "Text" popover button with OCR status polling and download/action items.
- `src/components/library/UploadQueue.jsx` Global floating panel displaying sequential book uploads in progress or failed.
- `src/components/reader/ReaderHost.jsx` Thin React host that mounts the imperative reader-core Reader and disposes it cleanly.
- `src/components/wiki/WikiHost.jsx` Thin React host that mounts the imperative reader-core Wiki workspace.
- `src/components/wiki/map/DetailCard.jsx` Detail card for a selected book, concept note, wiki entry, or theme in the Library Map.
- `src/components/wiki/map/EditionBoard.jsx` Parallel side-by-side comparison board for two editions/translations of the same work.
- `src/components/wiki/map/LinkRow.jsx` One tie of the Library Map in words: where it stands, what it leads to, the relation, and why.
- `src/components/wiki/map/MapDrawers.jsx` Utility drawers (saved versions, audit, vault search/export), full topic index, and sandboxed experimental visual panel.
- `src/components/wiki/map/MapSettings.jsx` Collapsible production drawer for the Library Map: account/model picker (with live switch), language, context mode, 1-click full library classification, series/book checklist selection, and start/rebuild/stop/delete actions.
- `src/components/wiki/map/MapShelf.jsx` The shelf of the wiki beside the library map: the same list, each of its books leading to its wiki.
- `src/components/wiki/map/MapStage.jsx` Main interactive stage of the Library Map: toolbar, canvas network/flow, metro swimlanes, edition comparison, tie card, HUD, and legend.
- `src/components/wiki/map/MetroBoard.jsx` Story-arc / theme swimlanes board: books in reading order as columns, continuous arcs as rows.
- `src/components/wiki/map/SpoilerBar.jsx` What the spoiler limit hides, and the per-series reading-position scrubber bar.
- `src/components/wiki/map/TieCard.jsx` What a tie of the Library Map means, beside its line: why, its two ends, and the other ties of the same two books.
- `src/components/wiki/map/useMapData.js` Data, polling, snapshot, spoiler-override, and vault actions hook for the Library Map page.
- `src/hooks/characterFaces.js` Shared character portrait metadata helpers and blob-URL face frame cache.
- `src/hooks/characterVoice.js` Pure character speech helpers: markdown stripping, sentence chunking, mouth envelope, and voice selection.
- `src/hooks/chatStream.js` Pure chat streaming store, option normalization, model fallback, and NDJSON turn consumer.
- `src/hooks/useAuth.js` Manages Firebase / local authentication state for the application shell.
- `src/hooks/useCharacterActions.js` Event handlers tying character selection, portrait drawing, style, sound, and voice playback to the chat session.
- `src/hooks/useCharacterVoice.js` Character speech synthesis playback queue via /api/speech with Web Audio loudness metering.
- `src/hooks/useCharacters.js` Character list, selection, style/sound preferences, portrait drawing queue, and cached blob face URLs.
- `src/hooks/useChatDrawerSize.js` Manages resizable chat drawer width (persisted per device), fullscreen toggle, and --chat-width layout sync.
- `src/hooks/useChatSession.js` Chat state, account/model defaults, history CRUD, undo, and isolated streaming store for zero full-log re-renders.
- `src/hooks/useLocale.js` Subscribes React components to interface language changes.
- `src/hooks/useRoute.js` History API router supporting /, /notes, /book/:id, /wiki, /calls, /files, /terms, and /admin.
- `src/hooks/useSortable.js` Drag/touch/keyboard reordering and folder-like drag-to-stack series creation for library book cards.
- `src/hooks/useTheme.js` Persists and applies the site color theme (green | light | black).
- `src/hooks/useUploadQueue.js` Sequential background book upload queue with progress, retry, cancel, and unload warning.
- `src/i18n/index.js` The words of the site in the reader's language.
- `src/i18n/words/en.js` Centralized English UI copy for Ink Reader.
- `src/i18n/words/tr.js` Centralized Turkish UI copy for Ink Reader.
- `src/main.jsx` React entry point: loads styles, applies saved reading settings, and mounts <App />.
- `src/pages/AdminPage.jsx` Administrator screen (/admin): accounts, disk usage, books, access control, OCR queue, and Firebase users.
- `src/pages/CallsPage.jsx` Background model calls screen (/calls): live NDJSON stream, token/duration stats, and follow-up prompts.
- `src/pages/FilesPage.jsx` My files (/files): all that the reader has, looked through like the folders of a computer.
- `src/pages/LibraryPage.jsx` Library screen (/): unified covers/series grid & list, shelves, filters, drag-sort, folder stacking, and dialogs.
- `src/pages/MapPage.jsx` Library Map (Atlas) page (/wiki?library): settings drawer, progress/quota alerts, context maps, spoiler bar, stage, detail card, drawers, and visual preview.
- `src/pages/NotesPage.jsx` My Notes screen (/notes): shelf & book filters, quote jump links, edit and delete dialogs.
- `src/pages/ReaderPage.jsx` Reader screen (/book/:id) hosting the imperative reader-core Reader.
- `src/pages/TermsPage.jsx` Terms of use and privacy (/terms): open to everyone, signed in or not.
- `src/pages/WikiPage.jsx` Wiki screen (/wiki): shared TopBar rendered in React above the imperative reader-core Wiki workspace.
- `src/services/admin.js` Administrator endpoint helpers.
- `src/services/ai.js` AI accounts, chats, characters, speech, and background model calls API helpers.
- `src/services/api.js` Core HTTP/stream client, auth token headers, and safe localStorage wrapper.
- `src/services/auth.js` Firebase Auth SDK loader, runtime config, and HttpOnly asset cookie lifecycle.
- `src/services/books.js` Library, shelf, note, OCR, and book upload requests.
- `src/services/files.js` REST client of the reader's own files (/files).
- `src/styles/admin.css` Sign-in overlay and /admin dashboard — dark petrol-green palette from the original Ink Reader.
- `src/styles/app.css` All styles of the site, in the order they apply.
- `src/styles/base.css` The site as a whole: its colours (three library themes), controls, windows and messages.
- `src/styles/calls.css` Background model calls (/calls): left session list, right terminal-like live output.
- `src/styles/chat.css` Personal AI Chat Drawer, history notch, resize handle, context popover, character stage, and model menu.
- `src/styles/files.css` My files (/files): places on the left, a folder's contents on the right, a file in a window above them.
- `src/styles/library.css` Library, shared top bar, Guide/Extension/Book-edit dialogs, uploads, and My Notes.
- `src/styles/map.css` Library Map (Atlas): values matched to the original design, supporting dark/light/black themes and mobile (390 px).
- `src/styles/objects.css` Oversized tables, images and equations in paged mode, zoom/pan modal, and special EPUB chapter styles.
- `src/styles/reader.css` An open book: petrol-green chrome, sidebars, modals, reading canvas, paged mode and PDF comparison.
- `src/styles/screens.css` What changes on small screens, in print and without motion.
- `src/styles/wiki.css` The wiki: the shelf at the left, the entries and their pages, the concept map.
- `vite.config.js` How the site is built into frontend/dist.

## extension/

- `account.js` Reader server connection and Firebase REST sign-in for the extension (service worker & options page only).
- `article.js` Main article extraction for web pages: headline + readable body blocks without menus, ads, comments or hidden text.
- `background.js` Toolbar button, Alt+P shortcut, selection context menu, offscreen audio document, and server token gate.
- `build.mjs` Copies shared reader modules (SHARED_SOURCES) and pdfjs-dist into extension/core/ for unpacked development, and builds the installable /reader-extension.zip in memory.
- `content.js` Injected on demand when the user clicks the toolbar icon, presses Alt+P, or uses the selection menu.
- `highlight.css` Word highlight via CSS Custom Highlight API: host page DOM stays untouched.
- `options.js` Extension options: connect an Ink Reader server and sign in to its account.
- `pdf-blocks.js` Groups PDF.js TextLayer spans into reading-order blocks (.reader-pdf-block) for read-aloud highlighting.
- `pdf-page.js` Replaces the browser's built-in PDF viewer with PDF.js + a selectable text layer for read-aloud.
- `player.js` Page read-aloud controller: reuses web/aloud.js & web/spoken.js inside a Shadow DOM toolbar without touching host DOM.
- `speech-bridge.js` Port bridge from host page (player.js) to the extension's offscreen audio page (speech.js).
- `speech.js` Offscreen audio engine (speech.html): plays the voices outside the host page's CSP.
- `watcher.js` Continuous DOM and SPA watcher for dynamic pages: live-updating boxes, streaming feeds/chats, infinite scroll, and route changes.
- `words.js` Pure dictionary lookup for extension contexts (including Service Worker where document is absent).

## worker/

- `home.mjs` The home computer reads books for the server: it asks for one, reads it with the engine of this folder (on the graphics card where there is one), and brings back the PDF with its text.

## deploy/

- `install.sh` Puts a built release in place of the running one; if the new one does not answer, the one before goes on. sudo bash deploy/install.sh /path/to/release The first time it takes over from the old reader.service on the same port.

## tools/

- `code-map.mjs` Writes CODE.md, the map of the code, from the code itself: what each file says of itself, the addresses, tables and settings.
- `compare-epub.py` How well a converted PDF keeps the paragraphs of the publisher's own EPUB of the same book. python3 -I tools/compare-epub.py document.json book.epub
- `import-library.mjs` node tools/import-library.mjs old-data new-data
- `lost-words.py` Words the PDF holds (by pdftotext) that its document does not, and the other way round. python3 -I tools/lost-words.py document.json book.pdf [last page]
- `mcp-store.mjs` Read-only SQLite store resolution and spoiler-filtering helpers for the Ink Reader MCP server.
- `mcp.mjs` Read-only Ink Reader MCP server over newline-delimited JSON-RPC 2.0 stdio (logs only to stderr).
- `score-truth.py` How much of the known text a document holds, in reading order (letters only). python3 -I tools/score-truth.py document.json truth.(json|txt) [key]

## Addresses

- server/app.mjs: `/api/auth/asset-session` `/api/firebase-config` `/api/runtime-config`
- server/routes/admin.mjs: `/api/admin/accounts/:uid` `/api/admin/accounts/:uid/access` `/api/admin/accounts/:uid/books` `/api/admin/accounts/:uid/books/:id` `/api/admin/books/:id` `/api/admin/firebase/users` `/api/admin/firebase/users/:uid/disabled` `/api/admin/firebase/users/:uid/revoke` `/api/admin/me` `/api/admin/summary`
- server/routes/books.mjs: `/api/books` `/api/books/:id` `/api/books/:id/cover` `/api/library` `/api/series` `/api/shelves` `/api/shelves/:name` `/api/themes`
- server/routes/calls.mjs: `/api/calls` `/api/calls/:id` `/api/calls/:id/ask`
- server/routes/chats.mjs: `/api/accounts` `/api/accounts/:id` `/api/accounts/:id/answer` `/api/accounts/:id/login` `/api/accounts/:id/use` `/api/chats` `/api/chats/:id` `/api/chats/:id/fullness` `/api/chats/:id/shorten` `/api/chats/:id/turn` `/api/undo/:turn`
- server/routes/compute.mjs: `/api/compute/claim` `/api/compute/jobs/:number/end` `/api/compute/jobs/:number/input` `/api/compute/jobs/:number/output` `/api/compute/jobs/:number/progress`
- server/routes/extension.mjs: `/reader-extension.zip`
- server/routes/files.mjs: `/api/files` `/api/files/content`
- server/routes/map.mjs: `/api/map` `/api/map/books/:id/finished` `/api/map/classify` `/api/map/model` `/api/map/run` `/api/map/versions` `/api/map/versions/:id` `/api/map/visual`
- server/routes/marks.mjs: `/api/books/:id/bookmark` `/api/books/:id/notes` `/api/books/:id/notes/:note` `/api/notes`
- server/routes/ocr.mjs: `/api/books/:id/ocr` `/api/books/:id/source.pdf` `/api/books/:id/text.pdf`
- server/routes/reading.mjs: `/api/books/:id/content` `/api/books/:id/epub` `/api/books/:id/files/*` `/api/books/:id/pages/:number` `/api/books/:id/pages/:number/words` `/api/books/:id/pictures/:picture` `/api/books/:id/position`
- server/routes/speech.mjs: `/api/speech` `/api/speech/voices`
- server/routes/vault.mjs: `/api/vault` `/api/vault.zip` `/api/vault/search` `/api/vault/search-mode`
- server/routes/wiki.mjs: `/api/books/:id/characters` `/api/books/:id/characters/:key` `/api/books/:id/characters/:key/portrait` `/api/books/:id/wiki` `/api/books/:id/wiki/pages` `/api/books/:id/wiki/pictures/:subject` `/api/books/:id/wiki/remarks` `/api/characters/:id/:style/:face` `/api/wiki-work` `/api/wiki-work/:id` `/api/wikis` `/api/wikis/:id`

## Tables of `ink.db`, `accounts.db` and `ocr.db`

- server/config/schema/map.mjs: `book_note_ties` `book_notes` `book_themes` `book_topics` `map_books` `map_cache` `map_editions` `map_group_books` `map_groups` `map_kinds` `map_links` `map_section_books` `map_sections` `map_series` `map_series_books` `map_state` `map_theme_refs` `map_themes` `map_topic_groups` `map_topic_items` `map_versions`
- server/config/schema/wiki.mjs: `character_pictures` `characters` `wiki_articles` `wiki_facts` `wiki_page_sources` `wiki_page_ties` `wiki_pages` `wiki_pictures` `wiki_remarks` `wiki_ties` `wikis`
- server/models/accounts.mjs: `accounts` `meta`
- server/models/store.mjs: `bookmarks` `books` `chats` `messages` `notes` `positions` `settings` `shelves` `undo`
- server/services/ocr.mjs: `jobs`
- ai/vault/search.mjs: `vault_docs`

## Settings (environment)

- document/scan/reader.mjs: `OCR_PYTHON`
- server/app.mjs: `CONTACT_EMAIL` `FIREBASE_SERVICE_ACCOUNT_FILE` `WORKER_SECRET`
- server/config/env.mjs: `READER_EXTENSION_ORIGINS`
- server/index.mjs: `DATA_DIR` `DISABLE_AUTH` `HOME_NETWORK` `HOST` `PORT`
- server/middleware/auth.mjs: `ADMIN_EMAILS` `ADMIN_UIDS` `DISABLE_AUTH` `FIREBASE_API_KEY` `FIREBASE_APP_ID` `FIREBASE_AUTH_DOMAIN` `FIREBASE_MESSAGING_SENDER_ID` `FIREBASE_PROJECT_ID` `HOME_NETWORK` `PUBLIC_ORIGIN`
- server/models/admin-users.mjs: `FIREBASE_SERVICE_ACCOUNT_FILE`
- server/models/quota.mjs: `MAX_ACCOUNT_GB`
- ai/vault/qmd-worker.mjs: `QMD_WORKER_IDLE_MS` `READER_QMD_FULL_RERANK`
- worker/home.mjs: `WORKER_SECRET`

## Tests

`accounts-of-models` `accounts` `books` `build` `calls` `characters` `chat` `code-map` `extension` `files` `fold` `fonts` `gemini-pro` `map` `order` `reader` `samples` `sandbox` `scan` `server` `spoken` `vault` `wiki` `words`
