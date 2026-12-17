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


## Memory Palace: search by meaning

Enter a phrase in Search Quotes and choose Meaning to find related
notes even when their wording differs. The existing keyword, tag, author and
work-title filters remain local. Select Meaning again (or edit the
query) to return to keyword filtering.

Meaning search uses the reader's own Gemini key from Conversations settings,
only after confirmation. It sends the search phrase and unindexed quote text
from the current Memory Palace collection to Google, not PDFs, conversations,
authors, tags or other readers' notes. Provider quotas and billing apply.
Plato keeps normalized, model-revision-bound vectors in SQLite and reuses them
on subsequent searches; quote edits and deletion invalidate the derivative.
The first search indexes in cancellable batches (closing the search panel
cancels unfinished requests). Search ranks up to 24
closest notes in the search pane while preserving their places in the Palace; long quotes are
represented by their first 2,000 UTF-8 bytes (without splitting characters).
No background indexing or external vector database is required.
