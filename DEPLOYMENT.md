# Deployment Plan

This project is best deployed as:

- a static frontend build
- a Node.js backend process
- a persistent SQLite database
- a persistent media directory for uploaded files and images

Because the backend stores uploaded covers, avatars, PDFs, and genre backgrounds on disk, the simplest production setup is a single VM or VPS for the backend, plus either:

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
- shared backend media: `/srv/imkdiread/shared/public`
- frontend build output: `/srv/imkdiread/current/frontend/dist`

Important:

- `DB_PATH` is configurable and should point to the shared SQLite file.
- `backend/public` is where the backend serves uploaded/static media from.
- The backend code does not currently expose `STATIC_DIR` via env, so production should mount or symlink the shared media directory to `/srv/imkdiread/current/backend/public`.

## Environment Variables

Backend needs:

- `PORT`
- `DB_PATH`
- `BACKEND_URL`
- `JWT_SECRET`
- `GUEST_INVITE_CODE`
- `GEMINI_API_KEY`

Frontend needs:

- `VITE_API_BASE_URL`

Recommended backend values:

```env
PORT=3001
DB_PATH=/srv/imkdiread/shared/database.sqlite
BACKEND_URL=https://api.example.com
JWT_SECRET=replace-with-a-long-random-secret
GUEST_INVITE_CODE=replace-with-your-invite-code
GEMINI_API_KEY=replace-with-your-gemini-key
```

Recommended frontend value when frontend and backend are split:

```env
VITE_API_BASE_URL=https://api.example.com
```

If frontend and backend are served from the same origin through a reverse proxy, `VITE_API_BASE_URL` can be omitted.

## Persistent Data

These paths must survive deploys and restarts:

- SQLite DB file at `DB_PATH`
- `backend/public/files`
- `backend/public/imgs/covers`
- `backend/public/imgs/avatars`
- `backend/public/imgs/users/avatars`
- `backend/public/imgs/screensavers`
- `backend/public/imgs/genres`

Everything in `backend/public` should be treated as runtime data.

## First-Time Server Setup

1. Install system packages for Node, npm, and your reverse proxy.
2. Create deploy directories:

```bash
mkdir -p /srv/imkdiread/shared
mkdir -p /srv/imkdiread/shared/public
mkdir -p /srv/imkdiread/shared/public/files
mkdir -p /srv/imkdiread/shared/public/imgs/covers
mkdir -p /srv/imkdiread/shared/public/imgs/avatars
mkdir -p /srv/imkdiread/shared/public/imgs/users/avatars
mkdir -p /srv/imkdiread/shared/public/imgs/screensavers
mkdir -p /srv/imkdiread/shared/public/imgs/genres
```

3. Clone or sync the repo to `/srv/imkdiread/current`.
4. Symlink shared media into the release:

```bash
rm -rf /srv/imkdiread/current/backend/public
ln -s /srv/imkdiread/shared/public /srv/imkdiread/current/backend/public
```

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

7. Ensure schema:

```bash
cd /srv/imkdiread/current/backend
DB_PATH=/srv/imkdiread/shared/database.sqlite npm run db:ensure
```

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

For each deploy:

1. Pull the new code into a fresh release or update the working tree.
2. Install dependencies:

```bash
cd /srv/imkdiread/current
npm install
```

3. Re-link `backend/public` to shared storage if needed.
4. Build frontend:

```bash
cd /srv/imkdiread/current
npm run build --prefix frontend
```

5. Apply schema drift fixes:

```bash
cd /srv/imkdiread/current/backend
DB_PATH=/srv/imkdiread/shared/database.sqlite npm run db:ensure
```

6. Restart backend.
7. Verify the live site.

You can automate the main release flow with:

```bash
cd /srv/imkdiread/current
bash scripts/deploy.sh --health-url https://api.example.com/api/health
```

Useful variants:

```bash
bash scripts/deploy.sh --skip-restart
bash scripts/deploy.sh --skip-smoke --service imkdiread
HEALTHCHECK_URL=https://api.example.com/api/health SYSTEMD_SERVICE=imkdiread bash scripts/deploy.sh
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
Environment=BACKEND_URL=https://api.example.com
Environment=JWT_SECRET=replace-with-a-long-random-secret
Environment=GUEST_INVITE_CODE=replace-with-your-invite-code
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

On the Plato VPS, Caddy imports `/etc/caddy/imkdiread-images.caddy` inside the Plato
site block in place of its original `handle /imgs/*` block. Install the image
delivery configuration from `deploy/imkdiread/` and the refresh script from
`scripts/refresh-image-variants.py` at the path in the systemd service. Install
Ubuntu's `python3-pil` package with WebP support and create
`/srv/imkdiread/shared/image-variants` writable by `caddy`. The `caddy` account
also needs read access to the public originals. Start the service and enable the
timer. Validate the Caddy configuration before reloading it.

The timer refreshes WebP copies of covers, screensaver photos, and avatars as
originals change. The generated files can be rebuilt from shared public media.
WebP-capable clients get cached, smaller images at the existing URLs. Other
clients and images without a WebP copy use the backend's original files.

## Post-Deploy Verification

Check these after each deploy:

1. Frontend loads and login page renders.
2. Admin login works.
3. `GET /api/health` returns `200`.
4. Explore page loads.
5. Detail page loads a work with:
   - cover
   - author link
   - tag dropdown
   - quotes
6. Upload flows still work:
   - work cover upload
   - author avatar upload
   - user avatar upload
   - PDF upload
7. Goodreads and Dropbox actions still open correctly.
8. Dictionary/Gemini actions work if `GEMINI_API_KEY` is configured.

## Backup Plan

Back up both:

- `/srv/imkdiread/shared/database.sqlite`
- `/srv/imkdiread/shared/public`

Minimum recommendation:

- daily SQLite backup
- daily media directory backup
- keep at least 7 daily restore points

For safer SQLite backups, stop the backend briefly during backup or use SQLite's online backup support through an external script.

## Known Deployment Constraints

- Public profiles are intentionally only visible to logged-in users.
- There is no dedicated unauthenticated health endpoint yet.
- Gemini-powered dictionary features depend on `GEMINI_API_KEY`.
- SQLite is appropriate for a single-node deployment, not a multi-writer horizontally scaled backend.

## Native client port

Open `native/PlatoNative.xcodeproj` directly in Xcode and select the shared `PlatoMac` or
`PlatoPad` scheme. Edit target membership and build settings directly in the project.
The targets require macOS 14 or iPadOS 17, respectively, and share SwiftUI views, PDFKit, and the
Foundation-based `PlatoAPI` client. To run `PlatoPad` on a physical iPad, select your development
team in Signing & Capabilities.

### Personal folders on macOS and iPadOS

After account creation or first sign-in on a device, connect one or more folders or skip setup.
Open **Profile → Sources** to add or disconnect folders later. Use a local folder or select a
Dropbox folder in Finder or Files. For a VPS, supply the final HTTPS WebDAV folder URL and
the credentials for a read-only account with permission to list and download files.

Plato scans connected folders and their subfolders. PDFs appear in Library and image files
appear in Photo Album. Files stay on the selected source. Access permissions, bookmarks,
PDF progress and quotes for personal files are stored on the device. The Profile heatmap
combines this device's reading activity with activity saved to the signed-in Plato account.

The existing account server still provides sign-in, messages, and its separate **Server Catalogue**
under Library Options.

### Personal folders on the web

After sign-up or first sign-in in a browser, connect a local folder, a Dropbox folder
available through the system file picker, or an HTTPS WebDAV folder. Open **Profile → Locations**
to add, refresh, or reconnect a folder. Review discovered PDFs under **Profile → Inbox**.
Confirmed works can be found in Search. Personal images appear in **Photo Album**. The home background uses images from these sources when available.

See [Prepare a VPS folder for Plato](README.md#prepare-a-vps-folder-for-plato) for a working
WebDAV configuration example.

A browser that supports persistent folder access can restore approved folders. Other browsers
ask for the folder again after reloading. The WebDAV server must allow the Plato site's exact
origin with CORS, including preflight requests for `PROPFIND` and `GET` and the
`Authorization`, `Depth`, and `Content-Type` headers. Credentials stay in the browser tab
during the connection and are discarded on reload or sign-out.

Personal PDF bookmarks and quotes stay in the current browser. Use **Save page** to set the
resume point. Profile combines personal reading activity with the account's hosted activity.

### Review discovered books on the web

Configure folders under **Profile → Locations**. Discovered PDFs are added to **Profile →
Inbox** for review. Each row opens the book's first bookmark, **Book Info**. Enter an
ISBN or search by title and author with **Find metadata**. **Read PDF identifiers** can
fill those fields from the PDF in your browser. The catalogue lookup sends only the ISBN
or title and author to the providers. Choose a match, edit any fields, and use the
checkmark to confirm. You can also enter metadata manually when a match or the PDF is
unavailable. Confirmed works appear in **Search** and **Catalogue**, and PNG files
from Locations supply the home wallpaper rotation.

Open Library works by default. Optionally set `OPEN_LIBRARY_CONTACT` to identify your
server's requests. To include Google Books results, enable the Books API in Google Cloud
and set `GOOGLE_BOOKS_API_KEY` on the server. Plato caches successful Open Library requests and queries both services only when a reader
requests a match in Book Info. Google Books can fill bibliographic facts and a source link.
Its cover preview is displayed with the results.

### Connect a Dropbox account once

1. In the [Dropbox App Console](https://www.dropbox.com/developers/apps), create a scoped
   Dropbox API app with **Full Dropbox** access so you can choose an existing library folder.
   Enable only `files.metadata.read` and `files.content.read`.
2. Register the exact web callback URI, for example
   `https://imkdiread.com/auth/dropbox`. The web host must serve the SPA on this path.
3. Set the backend variables below and restart it. Generate the encryption key with
   `openssl rand -base64 32`. Keep the key with your server secrets and retain it when
   restoring the database so the stored tokens can be decrypted.

   ```dotenv
   DROPBOX_APP_KEY=
   DROPBOX_APP_SECRET=
   DROPBOX_REDIRECT_URI=https://imkdiread.com/auth/dropbox
   DROPBOX_TOKEN_ENCRYPTION_KEY=
   ```

4. Sign in to Plato and choose **Connect Dropbox** under **Locations**. After authorizing,
   select **Choose folder** and save the folder containing your books or photos. That
   selection is available when you sign in to the same Plato account on another device.
   The backend encrypts the refresh and access tokens. Plato's browser requests use the
   existing Plato session. The Dropbox grant can be disconnected from Locations.

### Add an SFTP location on the web

**Locations** groups connections by how Plato accesses them. **My Computer** opens the
browser's device folder picker, which can include volumes mounted by Finder. **WebDAV**
connects directly to an HTTPS WebDAV endpoint, including one running on your computer.
**OAuth** contains Dropbox Account. **SFTP** connects from the Plato backend over SSH.

Configure the servers your Plato backend can reach before adding an SFTP folder in the web
interface. Get each SSH host key fingerprint through an authenticated server console, for
example with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Set the backend environment
variables and restart it. Generate the encryption key with `openssl rand -base64 32` and retain
it with your server secrets when restoring the database.

```dotenv
PLATO_SFTP_SERVERS='[{"id":"library","label":"My VPS","host":"imkdir.com","port":22,"fingerprint":"SHA256:replace-with-the-server-fingerprint","root":"/books"}]'
PLATO_SFTP_ENCRYPTION_KEY=
```

The `root` is the library directory as seen by the SFTP account. Omit it to use that account's
starting directory. Use a dedicated account with read access to the library. On OpenSSH,
the `internal-sftp -R` subsystem can enforce read-only access. Plato lists and downloads files
through SFTP and verifies the configured host key before sending credentials.
[OpenSSH SFTP reference](https://man.openbsd.org/sftp-server)

In Plato web, open **Profile → Locations → SFTP** and choose **Add SFTP folder**.
Select the configured server and optionally enter a directory within its library root. Sign
in with a password or private key for the SFTP account. Plato encrypts those credentials on
the backend and reuses the connection settings across devices signed in to the same account.
Discovered PDFs appear in **Inbox** for catalogue review. Images appear in **Photo Album**.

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
   The backend serves the dictionary assets from its configured local dictionary root.

For local Mac development, use `http://127.0.0.1:3001` with the seeded debug account.
The VPS preset uses `https://imkdiread.com`. A physical iPad needs a reachable HTTPS address
for a Mac-hosted server because its loopback address resolves to the iPad itself.

## Recommended Next Follow-Ups

- add `/api/health` for load balancer and uptime checks
- add `.env.example` files for backend and frontend
- automate deploy steps in a shell script or CI workflow
- automate database and media backups
