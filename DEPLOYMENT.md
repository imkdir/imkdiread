# Deployment Plan

This project is best deployed as:

- a static frontend build
- a Node.js backend process
- a persistent SQLite database
- a persistent media directory for uploaded files and images

Because the backend stores uploaded covers, avatars, and PDFs on disk, the simplest production setup is a single VM or VPS for the backend, plus either:

- static frontend files served by a CDN/static host, or
- static frontend files served by the same reverse proxy

## Recommended Architecture

Use a single Linux VM for the backend and persistent storage:

- `Node.js 22+`
- `npm 10+`
- `better-sqlite3` running against a local persistent disk
- `systemd` to run the backend
- `Caddy` or `nginx` as the reverse proxy

Recommended paths:

- app code: `/srv/imkdiread/current`
- shared database: `/srv/imkdiread/shared/database.sqlite`
- shared dictionary data: `/srv/imkdiread/shared/data/dictionaries`
- shared backend media: `/srv/imkdiread/shared/media`
- frontend build output: `/srv/imkdiread/current/frontend/dist`

Important:

- `DB_PATH` is configurable and should point to the shared SQLite file.
- `MEDIA_DIR` points to persistent media. Local development defaults to `data/media` in the checkout. Set `MEDIA_DIR=/srv/imkdiread/shared/media` for the production backend and maintenance commands.

## Dictionary data

Place each extracted volume under `data/dictionaries/<volume-id>/`. With the
default development database this path is relative to the Plato checkout. With
an external `DB_PATH`, it is relative to the directory containing
`database.sqlite`. For example, the path on the VPS is
`/srv/imkdiread/shared/data/dictionaries/OALD10`.

Keep each volume’s `browser/` directory, including `index.xhtml`, styles and
images, and its optional `aac/` directory together. The backend discovers volumes
on demand and reads the existing exports in place. The dictionary service keeps
headword indexes and appendix manifests in memory. Plato owns the drawer,
shared theme, navigation and audio controls in `frontend/src/ui/dictionaries`.
Local recordings can also play alongside an exact matching headword from an
online provider or a local volume without headword audio.

Provision dictionary data separately when setting up a host. Git releases and
SQLite backups do not carry these files. Existing deployments can keep their
current installation path through `PLATO_DICTIONARY_ROOT`. The server also
recognizes the former checkout-level `dictionaries/` path.

## Environment Variables

Core backend variables:

- `PORT`
- `DB_PATH`
- `BACKEND_URL`
- `JWT_SECRET`

Optional feature variables:

- `GEMINI_API_KEY` (AI Conversations)
- `PLATO_DICTIONARY_ROOT` (optional override for local dictionary data)
- `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, `DROPBOX_REDIRECT_URI`, `DROPBOX_TOKEN_ENCRYPTION_KEY` (Dropbox Locations)
- `OPEN_LIBRARY_CONTACT`, `GOOGLE_BOOKS_API_KEY` (Book Info online metadata lookup)

Signup creates guest accounts only and does not require an invitation code.
Before parsing signup payloads, the app limits requests to 8 per source
and 48 overall per hour per process and bounds concurrent password hashing.
It accepts the last forwarded source address only from a loopback reverse
proxy. Keep the backend behind the proxy; add edge limits for multi-process
deployments. Signup does not grant administrative access.

Profile preferences use typed columns in `profile_reader_preferences` and
ordered entries in `profile_dictionary_search_sources`. Before deploying
against an existing database, take a SQLite backup while the service is
stopped, then run the targeted preparation and the canonical schema check:

```bash
DB_PATH=/path/to/database.sqlite npm run db:prepare-reader-preferences --prefix backend
DB_PATH=/path/to/database.sqlite npm run db:check --prefix backend
```

The preparation also converts the unreleased JSON draft if present.
Application startup does not change the schema.

Frontend needs:

- `VITE_API_BASE_URL` (omit if frontend and backend share the same origin through a reverse proxy)

Recommended backend values:

```env
PORT=3001
DB_PATH=/srv/imkdiread/shared/database.sqlite
BACKEND_URL=https://api.example.com
JWT_SECRET=replace-with-a-long-random-secret
GEMINI_API_KEY=replace-with-your-gemini-key
```

`backend/.env` is loaded via `dotenv` when the backend starts. If you only edit `.env`, restart the backend service (`systemctl restart imkdiread`) for changes to take effect — no rebuild or `deploy.sh` run is needed.

### Local quote previews

Quote cards and PDF excerpts use Pillow and Fontconfig. PDF previews also use
Poppler. Install Fontconfig and Poppler on the development machine, then set up
the project's Python environment from the repo root.

```sh
python3 -m venv backend/.venv
backend/.venv/bin/python3 -m pip install 'Pillow>=10'
npm run dev
```

The development backend uses this environment for previews. Set
`PLATO_PREVIEW_PYTHON` in `backend/.env` to use a different interpreter.
Reopen **Share** after editing either preview renderer to see the latest image.
For quotes that match a passage on a hosted PDF page, **Share** offers a
cropped PDF excerpt alongside the quote card. Each option copies its own link.

## Persistent Data

These paths must survive deploys and restarts:

- SQLite DB file at `DB_PATH`
- `$MEDIA_DIR/files`
- `$MEDIA_DIR/imgs/covers` (`.png`, `.jpg`, `.webp`)
- `$MEDIA_DIR/imgs/work-artwork` (Work conversation artwork)
- `$MEDIA_DIR/imgs/avatars` (`.png`, `.jpg`, `.webp`)
- `$MEDIA_DIR/imgs/users/avatars` and `$MEDIA_DIR/imgs/users/banners`
- `$MEDIA_DIR/imgs/screensavers` (auto-seeded from `backend/app/assets/builtin-photos/` on startup or via `npm run photos:seed --prefix backend` when empty)

Plato creates the media subdirectories on startup. Image and hosted PDF URLs stay under `/imgs/` and `/files/`.
The *To the Lighthouse* seed lives in `$MEDIA_DIR/imgs/work-artwork/to-the-lighthouse.png`.
Include it with the media transfer or restore before preparing the database schema.

### Move an Existing Media Directory

Coordinate the VPS move with the backend release, image timer, and Caddy update.
Stop the backend and image timer and wait for any active image generation to
finish. With the destination absent, rename the shared media directory on the
same filesystem:

```bash
cd /srv/imkdiread/shared
test -d public && test ! -L public && test ! -e media && test ! -L media && mv -T -- public media
```

Set `MEDIA_DIR=/srv/imkdiread/shared/media` and install the updated image unit
and Caddy snippet before starting the updated backend. Verify a known
`/imgs/` URL and a published `/files/` URL. Then remove the old
`current/backend/public` symlink if it still points to the former shared
directory, and start the image timer. If rolling back to a release that
expects the old layout, stop the services, rename `media` back to `public`,
and restore the old unit, Caddy snippet, and symlink.

## First-Time Server Setup

1. Install system packages for Node, npm, and your reverse proxy.
2. Create deploy directories:

```bash
mkdir -p /srv/imkdiread/shared/media
```

3. Clone or sync the repo to `/srv/imkdiread/current`.
4. Set `MEDIA_DIR=/srv/imkdiread/shared/media` in the backend environment.

5. Install dependencies:

```bash
cd /srv/imkdiread/current
npm install
```

6. Build frontend:

```bash
cd /srv/imkdiread/current
npm run build --prefix frontend
```

7. Initialize a new database (one time only; use `db:check` for an existing database):

```bash
cd /srv/imkdiread/current/backend
DB_PATH=/srv/imkdiread/shared/database.sqlite npm run db:init
```

Normal deployments and server startup validate the existing schema without converting it.

8. Create the first admin:

```bash
cd /srv/imkdiread/current/backend
DB_PATH=/srv/imkdiread/shared/database.sqlite ADMIN_USERNAME=admin ADMIN_PASSWORD=change-me npm run create-admin
```

9. Run smoke tests against a test database before go-live:

```bash
cd /srv/imkdiread/current/backend
npm run test:smoke
```

## Release Procedure

From your local repo, run a single command to deploy to the VPS:

```bash
npm run deploy
```

(Equivalent to `bash scripts/deploy.sh`.)

This automatically:

1. Verifies the local git working tree is clean and resolves `HEAD`.
2. Uploads the commit and locks deployment on the VPS. Before changing the live checkout, it stages the previous Git revision and frontend build and verifies a pre-deploy SQLite snapshot.
3. Fast-forwards `/srv/imkdiread/current`, runs dependency installation, frontend type checking, bundling and lint, checks the existing database schema, runs backend smoke tests, and restarts the backend.
4. After a successful HTTP health check, keeps one rollback at `/srv/imkdiread/releases/rollback` and one database snapshot at `/srv/imkdiread/shared/backups/database-pre-deploy.sqlite`. It removes older artifacts from the deployment script’s managed layouts. Failed or unverified releases keep the previous verified copies, and a later successful deployment clears their staged artifacts.

The rollback folder records the previous Git revision, its frontend build, and the backup path. Restore the previous code and frontend together. Before restoring an older database snapshot, back up the current database separately. Use `scripts/sync-vps-database.sh` when you need an independent local copy.

Useful variants:

```bash
bash scripts/deploy.sh --skip-backup    # Reuse the retained snapshot if one exists
bash scripts/deploy.sh --allow-dirty
bash scripts/deploy.sh --ref main --skip-smoke
bash scripts/deploy.sh --host my-vps --user root --key ~/.ssh/id_ed25519
```

### Frontend-only releases

After deploying this version once with the normal `npm run deploy` command, use:

```bash
npm run deploy -- --frontend-only
```

This pushes the selected commit, fast-forwards the VPS checkout, installs only the
frontend's locked dependencies (`npm ci --prefix frontend --include=dev`),
type-checks, builds, lints, and checks the existing HTTP health endpoint. It does
not load the backend environment, prepare backend media directories, install
backend dependencies, back up or reconcile the database, run backend smoke tests,
or restart the backend service. The frontend is served directly from `frontend/dist`.

The VPS records the last completed full backend release in the local Git ref
`refs/plato/backend-release`. Frontend-only releases require that ref, a clean
server checkout, and no differences outside `frontend/` between the recorded
backend release and either the current checkout or incoming commit. Changes to
`shared/`, root dependencies, deployment scripts, or other non-frontend files
require a normal deployment. A full deployment invalidates the ref before changing
the backend; it is recorded again only after a successful release with dependency
installation and service restart and clean non-frontend sources. If the ref is
missing (including the first release with this script or an interrupted full
release), run a normal deployment. Do not manually advance the ref.

The existing `--skip-install`, `--skip-lint` and `--skip-healthcheck` options
still apply to frontend-only releases. For example, when frontend dependencies
are already current:

```bash
npm run deploy -- --frontend-only --skip-install
```

The guard covers tracked Git content, not API compatibility of frontend changes
or backend changes made outside the release procedure. Use a full deployment if
the frontend depends on new backend behavior.

To run only the on-host release steps directly on the VPS:

```bash
cd /srv/imkdiread/current
DB_PATH=/srv/imkdiread/shared/database.sqlite bash scripts/deploy.sh --local --health-url https://imkdiread.com/api/health
```

### Config-only reload (`.env` changes)

When only `/srv/imkdiread/current/backend/.env` changes (for example, adding Dropbox or API keys), restart the service directly:

```bash
systemctl restart imkdiread
```

## Suggested Backend Service

Example `systemd` unit:

```ini
[Unit]
Description=imkdiread backend
After=network.target

[Service]
Type=simple
WorkingDirectory=/srv/imkdiread/current/backend
Environment=PORT=3001
Environment=DB_PATH=/srv/imkdiread/shared/database.sqlite
Environment=MEDIA_DIR=/srv/imkdiread/shared/media
Environment=BACKEND_URL=https://api.example.com
Environment=JWT_SECRET=replace-with-a-long-random-secret
Environment=GEMINI_API_KEY=replace-with-your-gemini-key
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5
User=www-data
Group=www-data

[Install]
WantedBy=multi-user.target
```

## Suggested Reverse Proxy

Example `Caddyfile` with split frontend/backend domains:

```caddy
app.example.com {
  root * /srv/imkdiread/current/frontend/dist
  file_server
  try_files {path} /index.html
}

api.example.com {
  reverse_proxy 127.0.0.1:3001
}
```

If serving both from one domain, proxy `/api`, `/imgs`, and `/files` to the backend and serve the frontend build for everything else.

## Cover and Photo Delivery

The shared `/srv/imkdiread/shared/media/imgs` tree contains both originals and
generated WebP siblings. For example, `covers/book.jpg` can have
`covers/.plato-image-book.jpg.thumb.webp` and
`covers/.plato-image-book.jpg.preview.webp`. Media syncs exclude these generated
files, and the backend serves them through the original image URL.

- Cover lists and the photo album use `?size=thumbnail`, which falls back to a
  preview or the original when needed.
- Large covers and the active wallpaper request `?size=preview` first and
  display `?size=original` when it loads. A missing preview skips straight to
  the original. Requests without a size can still receive an optimized WebP.
- Personal photo uploads and their optional thumbnails use the authenticated
  SQLite-backed API.

Install Ubuntu's `python3-pil` package with WebP support. Install the refresh
script and units from `scripts/refresh-image-variants.py` and
`deploy/imkdiread/` at the paths in the service. The generator runs as the media
writer with write access limited to the listed image directories. Deploy the
backend and replace `/etc/caddy/imkdiread-images.caddy` with the proxy-only
snippet from the repo. Validate Caddy before reloading it, then run
`systemctl daemon-reload` and enable `imkdiread-images.timer`. Run
`imkdiread-images.service` once to populate sibling files from the originals.
After verifying thumbnail and original responses, the old shared
`image-variants` directory can be retired.

## Signup notices (optional)

The auth server records an anonymous event in the signup transaction when
`PLATO_SIGNUP_NOTICES=1`; old accounts are not backfilled. A separate timer
sends a plain notice to the owner, never to the new account. No API key is
needed by the web-facing process.

1. Back up and explicitly prepare the existing database offline, before
   starting the release: from the new checkout run
   `node backend/scripts/prepare-signup-notices.js /srv/imkdiread/shared/database.sqlite`.
   Run against the intended database and retain the backup. This is not run on
   application start or automatically on deploy.
2. Verify a sending subdomain in Resend and create a sending-only key scoped to
   it. In a root-only file at `/etc/imkdiread/signup-notices.env` (mode 0600),
   set `RESEND_API_KEY`, `PLATO_NOTICE_FROM`, and `PLATO_NOTICE_TO`. Keep the
   key out of the repository and the web server’s environment.
3. After approving the notification text, deploy the release. Enable
   `PLATO_SIGNUP_NOTICES=1` for the main service and restart it to start
   capturing new registrations. Install the checked-in
   `imkdiread-signup-notices.service` and `.timer`; reload systemd and enable
   the timer. Use just one worker on this VPS.
4. Check the journal for acceptance and verify a message in the owner’s inbox.
   For a disable, turn off the timer, remove the web service flag, and restart
   the web service. Pending rows are retained; check them before re-enabling.
   Ambiguous requests beyond the retry window are held for review rather than
   automatically risking duplicate mail. Check Resend’s history before
   retrying such a notice.

## Post-Deploy Verification

Check these after each deploy:

1. Verify the deployed Git tree is the intended `main` tree. Request the
   public HTML and verify its entry and relevant lazy chunks are JavaScript
   from that build, not a cached release or an HTML fallback.
2. `GET /api/health` returns `200`. Home page loads with wallpaper rotation
   and `Resume reading`, and **Library** search / **Browse all** loads.
3. Sign in on the production origin. A signed-in localhost tab is not
   evidence for production. Check admin sign-in and, with a regular
   authorized account, open **Profile → Memories** and **Profile → Privacy**.
   Try keyword search; in a disposable profile, verify that quote and
   conversation privacy choices survive reload independently. Compare a
   fresh tab with a tab that was open before the release when investigating
   lazy-load regressions.
4. Reader opens a book with:
   - Book Info (cover, authors, tags, admin edit button)
   - Quotes (clipboard paste button and quote list)
   - Conversations (if `GEMINI_API_KEY` is configured)
   - Dictionary (if local volumes are installed)
5. Profile flows work:
   - Photo Album (built-in starter photos and personal uploads)
   - Authors dashboard (admin)
   - Locations (Finder and Dropbox, if configured)
6. Upload flows still work (book cover, author avatar, user avatar, PDF, Photo Album).

## Backup Plan

Back up both:

- `/srv/imkdiread/shared/database.sqlite`
- `/srv/imkdiread/shared/media`

Minimum recommendation:

- daily SQLite backup
- daily media directory backup
- keep at least 7 daily restore points

For safer SQLite backups, stop the backend briefly during backup or use SQLite's online backup support through an external script.

## Known Deployment Constraints

- Public profiles are intentionally only visible to logged-in users.
- AI Conversations depend on `GEMINI_API_KEY`. Local dictionary volumes are discovered from the dictionary data directory.
- SQLite is appropriate for a single-node deployment, not a multi-writer horizontally scaled backend.

## Personal folders on the web

Open **Profile → Locations** to add, refresh, or remove Finder and Dropbox folders.
Finder remembers the selected folder in browsers that can store a folder handle. If
access expires, use the folder row's **Allow folder access** action. Choose **Allow on
every visit** if Chrome offers it. Browsers that only support a one-time folder picker
need the folder selected again after reloading.

Discovered PDFs appear in **Profile → Inbox** for catalogue review. Book Info fills work
metadata from Open Library / Google Books matches and lets you edit title, authors, tags,
introduction, pages, or cover before saving with the checkmark. Confirmed works appear in
**Library**. Drafts whose locations are unavailable move out of the review queue and can be
removed individually or cleared in **Inbox → Unreachable**. Admins can also edit catalogue
Book Info directly from any book's Book Info panel and manage author profiles in **Profile → Authors**.

Open **Profile → Photo Album** to browse built-in starter photos, images from Locations, and
uploaded personal photos. Uploaded covers and personal photos are accessible only to their
account owner. Personal PDF progress stays in the current browser; enter a page number on
the progress bar to set the resume point. Quotes, conversations, and saved words for personal
books belong to the signed-in Plato account. Opening a personal book imports its existing
browser-local quotes.

Open Library works by default. Optionally set `OPEN_LIBRARY_CONTACT` to identify your
server's requests. To include Google Books results, enable the Books API in Google Cloud
and set `GOOGLE_BOOKS_API_KEY` on the server. The metadata lookup sends the title and author.

### Connect a Dropbox account once

1. In the [Dropbox App Console](https://www.dropbox.com/developers/apps), create a scoped
   Dropbox API app with **Full Dropbox** access so you can choose an existing library folder.
   Enable only `files.metadata.read` and `files.content.read`.
2. Register the callback for the Plato site you are using under **Settings → OAuth 2 → Redirect URIs**
   in the Dropbox App Console. Use `http://127.0.0.1:5173/auth/dropbox` for the local Vite app and
   `https://imkdiread.com/auth/dropbox` for the deployed site. The origin, port, and path must match
   exactly. Vite already opens the Plato app at that path. A production host should return Plato’s
   `index.html` when the browser requests `/auth/dropbox`, so the app can finish connecting Dropbox.
3. Set the backend variables below in `backend/.env` (using the callback for that backend), then restart the backend (`systemctl restart imkdiread` on the VPS). Generate the encryption key with
   `openssl rand -base64 32`. Keep the key with your server secrets and retain it when
   restoring the database so the stored tokens can be decrypted.

   ```dotenv
   DROPBOX_APP_KEY=
   DROPBOX_APP_SECRET=
   DROPBOX_REDIRECT_URI=https://imkdiread.com/auth/dropbox
   DROPBOX_TOKEN_ENCRYPTION_KEY=
   ```

4. Sign in to Plato and choose **Connect** under Dropbox in **Profile → Locations**.
   Authorize Dropbox, then choose **Add** to select a folder (or **Change** later to switch folders).
   The selection is available when you sign in to the same Plato account on another device.
   The backend encrypts the refresh and access tokens. Removing a folder leaves the Dropbox
   account connected so you can choose another folder.

### Server catalogue and metadata

1. **Library and reader.** The sidebar contains Library, Photo Album, Profile, in-progress books, and work
   hashtags. Sidebar search matches titles, authors, and tags. Books open in PDFKit, with server
   editions and existing Dropbox shared PDFs. The window toolbar hosts Focus Guide and opens
   the Book Info, Quotes, Conversations, and Dictionary inspectors.
2. **Library administration.** An administrator can open Library Options → Library Administration
   to create or edit a work. The same form edits its title, page count, introduction, source links,
   author relationships, and hashtags on the connected server. The web and native clients read
   from that server's SQLite database through the same backend.
3. **Publishing metadata.** Save the work on the source server, then choose Publish to VPS.
   Sign in as an administrator on the destination, compare the proposed changes, and publish.
   The metadata endpoint compares the reviewed version inside the write transaction. Publishing
   transfers one work's metadata and relationships and the Dropbox link, while personal reading
   progress, quotes, and media live on their respective servers.
4. **Dictionary.** The inspector uses the book's saved words and installed dictionary volumes.
   The backend serves dictionary documents and audio from persistent dictionary storage.

For local Mac development, use `http://127.0.0.1:3001` with the seeded debug account.
The VPS preset uses `https://imkdiread.com`. A physical iPad needs a reachable HTTPS address
for a Mac-hosted server because its loopback address resolves to the iPad itself.

## Recommended Next Follow-Ups

- add `.env.example` files for backend and frontend
- automate database and media backups via cron/systemd timers
