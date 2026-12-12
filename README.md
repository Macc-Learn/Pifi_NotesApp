# Pifi_NotesApp (Notes for PiFi)

A small **PiFi app**: a shared to-do list stored on your Raspberry Pi. Open it
from the PiFi Shell on your phone; every paired phone sees the same list and
changes show up on all of them right away.

It is a normal third-party PiFi app, built only on PiFi's public pieces
(its tile icon is `icon.svg`, named in `pifi.json`; the Pi sends it to phones itself):

- **Backend** (`server/`): a Node.js process that PiFi Runtime starts and
  supervises. It uses [`@pifi/sdk`](https://github.com/Macc-Learn/PiFi_Runtime)
  and keeps the notes in its private data folder (`PIFI_DATA_DIR`).
- **Web page** (`web/`): a static page published on GitHub Pages. The PiFi
  Shell opens it in a sandboxed frame; it talks to the backend through
  `@pifi/client`, over the phone's direct connection to the Pi.

> Experimental, like PiFi itself. Not security-audited.

## How it talks to PiFi

| Request (`op`) | Payload | Reply |
|---|---|---|
| `list` | | `{ rev, notes: [{ id, text, done, createdAt, updatedAt }] }` |
| `add` | `{ text }` | the new note |
| `update` | `{ id, text?, done? }` | the updated note |
| `delete` | `{ id }` | `{ deleted }` |
| `clear-done` | | `{ cleared }` |

After every change the backend emits a `changed` event (`{ rev }`); open pages
fetch the list again. Errors carry a code: `BAD_REQUEST`, `NOT_FOUND`, `FULL`.

Limits: 500 characters per note, 300 notes, and the whole list must fit in one
PiFi message (56 KiB). Changes are applied one at a time and saved atomically
to `${PIFI_DATA_DIR}/notes.json` (mode 0600).

## Install on your Pi

Needs a **PiFi Runtime with app data folders** (`PIFI_DATA_DIR`) **and app icons**
(the `icon` manifest field). Both are on the PiFi_Runtime branch
`claude/inspiring-johnson-l49r4q`; an older Runtime refuses this `pifi.json`
("unknown key icon"). Update the Runtime on the Pi first.

```bash
cd /var/lib/pifi/registered-apps
sudo -u pifi git clone https://github.com/Macc-Learn/Pifi_NotesApp notes   # the folder MUST be named "notes"
cd notes
sudo -u pifi npm install --omit=dev        # installs only @pifi/sdk and what it needs
```

PiFi checks every app's files against a hash in its `pifi.json` before starting it:

```bash
sudo -u pifi PIFI_HOME=/var/lib/pifi pifi hash notes
# paste the printed "sha256-..." into notes/pifi.json as  "hash": "sha256-..."
sudo -u pifi PIFI_HOME=/var/lib/pifi pifi reload
```

(While trying things out you can run the daemon with `PIFI_DEV=1` instead,
which skips the hash check. Don't do that on a Pi you rely on.)

Then on your phone: open the PiFi Shell → your Pi → **Notes** → **Start** →
**Open**. The first time, the Shell asks whether to open
`https://macc-learn.github.io` inside PiFi; that is this repo's web page.

**Updating:** `git pull`, `npm install --omit=dev`, then `pifi hash notes`
again (any code change changes the hash). Your notes live in
`/var/lib/pifi/app-data/notes/`, outside the app folder, so updates never touch them.

## Develop

```bash
npm install          # also installs @pifi/client and Vite for the web page
npm test             # backend tests (one of them runs the real server against a fake PiFi)
npm run build:web    # builds the page into dist/
```

To try it against a real PiFi daemon on your computer, follow "Run the daemon"
in the PiFi_Runtime README, put this folder (with `node_modules`) in
`pifi-data/registered-apps/notes`, and point `frontend` in `pifi.json` at
`http://localhost:<port>/` where you serve `dist/` (allowed with `PIFI_DEV=1`).

The page is plain JavaScript, built into ONE classic script (`notes.js`) on
purpose: inside the Shell's sandbox the page has no origin of its own, and
module scripts would need CORS headers from whatever serves them.

### Where the PiFi libraries come from

`@pifi/sdk` and `@pifi/client` are installed from the PiFi_Runtime GitHub
release `libs-v0.3.0` (see `package.json`). To move to a newer release, change
the tag in both URLs.

## Publish the web page

`.github/workflows/pages.yml` runs the tests, builds the page and publishes it
on every push to `main`. One-time: **Settings → Pages → Source: GitHub Actions**.
The page then lives at `https://macc-learn.github.io/Pifi_NotesApp/`, which is the
`frontend` in `pifi.json`.

Note: every `*.github.io` page of an account shares one origin. That's fine
for testing; a real deployment should use its own domain.

## License

MIT
