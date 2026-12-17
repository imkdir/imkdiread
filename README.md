# Plato

Plato is a web PDF reader. Personal folders supply books to **Library** and images to **Photo Album**.

PlatoMac and PlatoPad live in the separate `plato-native` repository. Open `PlatoNative.xcodeproj` there to work on the native apps.

- [Web deployment and local development](DEPLOYMENT.md)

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


## Memory Palace: quote search

Enter ordinary text and press Return or the search icon. With a Gemini API
key configured, plain-text search ranks related quotations by meaning.
Without a key, the same action searches by keyword without contacting a
provider. Hashtags, author and work-title filters still filter the Palace
locally as you type.

The search includes all visible saved quotations owned by the reader,
including personal-book quotes and quotes without artwork. Results with an
existing paper open that paper; other results open the saved quote in the
reader. The Palace retains the spatial positions of its existing papers.

Meaning search uses the reader's own Gemini key from Conversations settings
after explicit consent. Only the search phrase and unindexed quote text are
sent to Google, never PDF files, conversations, tags, or other readers' notes.
Provider quotas and billing apply. Plato reuses content-bound vectors from
SQLite; edits and deletion invalidate them. Indexing happens in cancellable
batches on demand. Search returns up to 24 results; long passages are
represented by the first 2,000 UTF-8 bytes without splitting characters.
No background indexing or external vector database is required.
