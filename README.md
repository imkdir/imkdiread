# Plato

Plato is a web PDF reader. Personal folders supply books to **Library** and images to **Photo Album**.

PlatoMac and PlatoPad live in the separate `plato-native` repository. Open `PlatoNative.xcodeproj` there to work on the native apps.

- [Web deployment and local development](DEPLOYMENT.md)

## Local catalogue mirror

Do not point development media at a writable mount of production. On the
Mac with the read-only pull configured, run:

```sh
python3 scripts/sync-dev-mirror.py
bash scripts/dev-mirror-session.sh
```

The first command pulls only the public catalogue and its referenced media.
It publishes a new local baseline only after the database and files agree.
It does not copy accounts, private Library data, or mail queues. An hourly
refresh can update that baseline without changing a running dev session.

The second command starts from a writable local copy. It preserves your
existing experiment by default. To take the latest verified baseline, stop
dev and run `bash scripts/dev-mirror-session.sh --fresh`; this archives the
previous experiment. Create or use a separate local test account.

## Photo Album

Built-in Photo Album wallpapers are stored in `data/media/imgs/screensavers/`
(or `$MEDIA_DIR/imgs/screensavers/` when configured).
On backend startup (or when running `npm run photos:seed --prefix backend`), Plato
automatically seeds the starter photos from `backend/app/assets/builtin-photos/` when
the media directory’s `imgs/screensavers/` folder contains no images, so every
profile starts with home screen wallpapers instead of a blank screen.

- **Built-in photos:** Every profile automatically includes the built-in photos from
  `imgs/screensavers/` in its Photo Album. Any user can remove a built-in
  photo from their own album without affecting other profiles or deleting the shared file.
- **Personal photos:** Photos uploaded by a user are stored privately in SQLite and can
  only be viewed and deleted by that user.
- **Home wallpaper:** Clicking a photo in **Photo Album** while on the home page rotates
  the home page wallpaper to that image; on other pages, clicking a photo opens the viewer.

## Memory Palace search

Open **Profile → Memories** after signing in. Search saved quotes and past
conversations together. Without a Gemini key, Plato uses keywords. With
a key, meaning search is available for the sources allowed under
**Profile → Privacy**. You can set *Ask first*, *Allow*, or *Off* separately
for quotes and conversations. Off keeps keyword search available. An
allowance for one source does not authorize the other.

For an enabled meaning search, Google receives the search phrase and up to
2,000 UTF-8 bytes of each unindexed quote or message, including private text
and inline excerpts, but never attached files. Gemini quota and charges can
apply. Plato reuses vectors stored in SQLite; opt-out stops new sharing but
does not delete saved vectors or recall text already sent.

## Browse the published catalogue

In the PDF reader, open **Search → Browse all** while signed in or as a
guest. The same published books, alphabet, and Grid/Text views are available
without opening Profile. This browser remembers the view. Personal files
and account actions remain separate from published browsing.

## Reader controls without an account

The PDF reader’s settings work before sign-in. This browser keeps your page
layout, viewer, side-button and Reading Guide choices. Creating an account
copies those reader preferences to your profile so they’re available when
you sign in on another browser. This does not copy API keys or search consent.

## Profile and browser preferences

Signed-in readers' layout, appearance, Reading Guide, catalogue view,
pane order, dictionary order and default model sync through typed,
validated profile fields. A Reader wallpaper can sync if it is a built-in
photo or a photo already uploaded to that account. A local file stays local.
Plato imports previously saved browser preferences only where the account
has no value yet. Guest preferences stay in this browser until signup.

Do not sync login sessions, API keys, external-sharing decisions, local
folder handles or paths, private cached search results, temporary drafts or
recovery receipts, or pixel measurements such as sidebar width. Separate
settings from those device- or browser-specific values. Requiring a fresh
choice on another browser is intentional for permissions and credentials.
