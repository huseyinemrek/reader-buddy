# On a server

The server needs Node.js 22.13 or newer in `/opt/reader/node`, a user `reader`, and its settings in `/etc/reader/reader.env`:

| Setting | Meaning |
| --- | --- |
| `HOST`, `PORT` | Where it listens |
| `DATA_DIR` | Folder of the books and databases, outside `/opt/reader`, owned by `reader` |
| `FIREBASE_*`, `ADMIN_UIDS`, `ADMIN_EMAILS` | Sign-in and who may open `/admin` |
| `CONTACT_EMAIL` | Shown on `/terms` and in the guide, for feedback and complaints |
| `OCR_PYTHON` | Python with `document/scan/requirements.txt`, to read scanned books on the server itself |
| `WORKER_SECRET` | At least 32 random characters: lets a home computer read books for the server |

Every push to `main` is tested and put in place by `.github/workflows/deploy.yml`. It needs four secrets of the repository: `VPS_HOST`, `VPS_USER` (may use `sudo` without a password), `VPS_SSH_KEY` and `VPS_KNOWN_HOSTS` (the server's line from `ssh-keyscan`).

By hand, build a release on the server and put it in place:

```sh
npm ci --omit=dev
npm --prefix frontend ci && npm --prefix frontend run build && rm -rf frontend/node_modules
sudo bash deploy/install.sh "$PWD"
```

If the new release does not answer, the one before is started again. The first installation takes over from the old `reader.service`: every account gets its own library, and the old application and its data are left as they were. To go back to it: `sudo systemctl disable --now ink-reader && sudo systemctl enable --now reader`. What was read or written in the new one is then not in the old one; to bring the old library over once more, take `ink` out of `DATA_DIR` first.

Accounts of AI companies are not brought over; each reader connects theirs again.

## Scanned books

The packages that read pictures of pages stand beside the application, so that a new release leaves them alone:

```sh
sudo apt-get install python3-venv
sudo python3 -m venv /opt/reader/ocr
sudo /opt/reader/ocr/bin/pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu   # without a graphics card
sudo /opt/reader/ocr/bin/pip install -r /opt/reader/ink/document/scan/requirements.txt
```

Then `OCR_PYTHON=/opt/reader/ocr/bin/python` goes into the settings. The user `reader` may not write into that folder, so read any page once with `sudo` to fetch the models of RapidOCR; the others come to the home of `reader` on first use.

## Reading at home

Scanned books are read faster on a computer with a graphics card. It asks the server for work; no port is opened at home. In a copy of this folder at home, `.env.worker` holds the same `WORKER_SECRET` and either `VPS_URL=https://…` or, for a tunnel, `SSH_HOST`, `SSH_USER`, `SSH_KEY_FILE` (and `SSH_PORT`, `SSH_REMOTE_PORT` with the port of the server). Then:

```sh
npm run worker
```

In the menu for making the text, choose “My computer”; only an administrator of the site has that choice. A book whose reading was cut off, here or at home, goes on from the page it had come to.
