# Reader Buddy

[Türkçe](#türkçe)

Reader Buddy is a web application for reading your own EPUB and PDF books. It keeps your place, reads aloud, turns scanned pages into text, and answers questions about a book. The interface shows its working name, *Ink Reader*, and is available in Turkish and English.

This is a clean rewrite of the application in [IremXErkan/reader-buddy](https://github.com/IremXErkan/reader-buddy). It keeps the same interface and the same foundation (React, Vite, Tailwind CSS, Express, SQLite).

**Status:** in development. Everything of the application it replaces is here; making pictures with an AI account and running it on a public server have been tested only with stand-ins so far.

## What it does

- **Library:** upload EPUB, PDF, HTML and HTMLZ files; shelves, series, search, sorting by hand.
- **Reader:** the printed PDF page and its text side by side. Scroll, or read one page at a time; select and copy on either side.
- **Faithful text:** sizes, colours, italics, columns, vertical and sideways writing come from the source page.
- **Scanned PDFs:** PP-OCR reads the page and PP-DocLayout says what each part is. Both see the whole page.
- **Reading aloud** with the spoken word marked, and a Chrome/Edge extension that does the same on other sites.
- **Chat, characters, wiki and a map of the library**, with drawn or painted pictures, with an AI account that you connect yourself.

## Run it

Needs Node.js 22.13 or newer.

```sh
npm install
npm --prefix frontend install
npm run build
npm start
```

Then open <http://127.0.0.1:3500>. Without sign-in configured, the server only accepts connections from your own computer. Books are kept in `data/`.

### Scanned pages (optional)

```sh
python3 -m venv .venv
.venv/bin/pip install -r document/scan/requirements.txt
npm start
```

The models are downloaded on first use.

### Settings

| Variable | Meaning |
| --- | --- |
| `HOST`, `PORT` | Address of the server (`127.0.0.1`, `3500`) |
| `DATA_DIR` | Where books and databases are kept |
| `OCR_PYTHON` | Python that has the packages for scanned pages, if not the one in `.venv` |
| `CONTACT_EMAIL` | Shown to visitors for feedback and complaints |
| `PUBLIC_ORIGIN` | Public address of the site |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID`, `FIREBASE_MESSAGING_SENDER_ID` | Sign-in with Firebase; every user then has their own library |
| `ADMIN_UIDS`, `ADMIN_EMAILS` | Who may open `/admin` |
| `WORKER_SECRET` | Lets a computer at home read scanned books for the server |

`npm start` also reads a file `.env`. How to run it on a server, and how a home computer helps it, is in [deploy/README.md](deploy/README.md).

## How it is built

| Folder | Job |
| --- | --- |
| `document/` | Reads a PDF once and makes one document of it. The reader, EPUB export, search, speech and AI all use that document |
| `server/` | Express: routes, controllers, models, middleware, services |
| `frontend/` | React pages and components |
| `reader-core/` | The reading surface, in plain JavaScript modules |
| `ai/` | Model accounts, chat, wiki, map, pictures |
| `worker/` | Reads scanned books at home for the server |
| `deploy/` | Installation on a server |
| `extension/` | Browser extension |
| `test/` | Tests for the Node.js test runner |

Each reader has their own folder and SQLite database. What every file does, and all addresses, tables and settings, is in [CODE.md](CODE.md). Pull requests are welcome.

## Tests

```sh
npm test
```

The browser tests need [Puppeteer](https://pptr.dev) (`npm install --no-save puppeteer`) and are skipped without it.

## Türkçe

Reader Buddy, kendi EPUB ve PDF kitaplarını okuman için bir web uygulamasıdır. Kaldığın yeri saklar, sesli okur, taranmış sayfaları metne çevirir ve kitap hakkındaki sorularını yanıtlar. Bu depo, uygulamanın aynı arayüz ve aynı teknik temelle (React, Vite, Tailwind CSS, Express, SQLite) temiz biçimde yeniden yazılmış hâlidir ve geliştirilmesi sürüyor. Yerini aldığı uygulamanın bütün özellikleri burada; yapay zekâ hesabıyla görsel üretimi ve herkese açık sunucuda kurulum şimdilik yalnız taklitlerle denendi.

Kurulum için yukarıdaki dört komutu çalıştırıp <http://127.0.0.1:3500> adresini aç.

## License

[MIT](LICENSE)
