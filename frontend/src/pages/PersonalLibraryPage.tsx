import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AppIcon } from "../components/AppIcon";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { itemKey, personalBookLink, type LibraryItem } from "../services/personalLibrary";
import "./PersonalLibraryPage.css";

function openSources() {
  window.dispatchEvent(new Event("open-reader-sources"));
}

function MediaShell({ title, controls, children }: { title: string; controls?: ReactNode; children: ReactNode }) {
  return (
    <div className="personal-media">
      <header className="personal-media__header">
        <nav aria-label="Personal library">
          <Link to="/">Home</Link>
          <Link to="/library">Library</Link>
          <Link to="/photos">Photo Album</Link>
        </nav>
        <h1>{title}</h1>
        {controls}
      </header>
      {children}
    </div>
  );
}

function EmptyMedia({ message }: { message: string }) {
  const { snapshot } = usePersonalLibrary();
  const scanning = Object.values(snapshot.status).some(({ state }) => state === "scanning");
  return (
    <div className="personal-media__empty">
      <p role="status">{scanning ? "Scanning sources…" : message}</p>
      <button type="button" onClick={openSources}>Sources</button>
    </div>
  );
}

export function PersonalLibraryPage() {
  const { snapshot } = usePersonalLibrary();
  const [query, setQuery] = useState("");
  const [coverMode, setCoverMode] = useState(true);
  const terms = query.trim().toLocaleLowerCase().split(/\s+/);
  const books = snapshot.items.filter((item) => item.media === "pdf" &&
    terms.every((term) => item.title.toLocaleLowerCase().includes(term)));
  return (
    <MediaShell title="Library" controls={
      <div className="personal-media__controls">
        <input aria-label="Find in Library" placeholder="Find in Library" type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
        <button type="button" aria-label="Cover view" aria-pressed={coverMode} onClick={() => setCoverMode(true)}><AppIcon name="books-vertical" size={18} /></button>
        <button type="button" aria-label="List view" aria-pressed={!coverMode} onClick={() => setCoverMode(false)}><AppIcon name="list" size={18} /></button>
      </div>
    }>
      {books.length ? (
        <ul className={coverMode ? "personal-media__grid" : "personal-media__list"}>
          {books.map((book) => (
            <li key={itemKey(book.sourceId, book.path)}>
              <Link to={personalBookLink(book)}>
                <span className="personal-media__cover"><AppIcon name="book-closed" size={coverMode ? 36 : 18} /></span>
                <span>
                  <strong>{book.title}</strong>
                  <small>{snapshot.preferences.sources.find(({ id }) => id === book.sourceId)?.name}</small>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <EmptyMedia message={query.trim() ? "No PDFs match your search." : "PDFs in your connected folders appear here."} />}
    </MediaShell>
  );
}

function Photo({ item, thumbnail = false }: { item: LibraryItem; thumbnail?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(!thumbnail);
  const [decodeFailed, setDecodeFailed] = useState(false);
  const result = usePersonalMedia(visible ? item : undefined);
  useEffect(() => {
    const element = ref.current;
    if (!element || visible) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setVisible(true);
      observer.disconnect();
    }, { rootMargin: "100px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);
  return (
    <span className="personal-media__photo" ref={ref}>
      {result?.url && !decodeFailed ? <img src={result.url} alt={thumbnail ? "" : item.title}
        onError={() => setDecodeFailed(true)} loading={thumbnail ? "lazy" : "eager"} /> :
        result?.error || decodeFailed ? <span>{thumbnail ? "Preview unavailable" : result?.error || "This image format couldn’t be previewed in your browser."}</span> :
          <AppIcon name="instagram" size={28} />}
    </span>
  );
}

export function PhotoAlbumPage() {
  const { snapshot } = usePersonalLibrary();
  const [selected, setSelected] = useState<LibraryItem>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [limit, setLimit] = useState(24);
  const photos = snapshot.items.filter(({ media }) => media === "image");
  return (
    <MediaShell title="Photo Album">
      {photos.length ? (
        <>
          <ul className="personal-media__grid personal-media__album">
            {photos.slice(0, limit).map((photo) => (
              <li key={itemKey(photo.sourceId, photo.path)}>
                <button type="button" onClick={() => { setSelected(photo); dialog.current?.showModal(); }}>
                  <Photo item={photo} thumbnail />
                  <span>{photo.title}</span>
                </button>
              </li>
            ))}
          </ul>
          {limit < photos.length && <button type="button" onClick={() => setLimit(limit + 24)}>Show more</button>}
        </>
      ) : <EmptyMedia message="Images in your connected folders appear here." />}
      <dialog ref={dialog} className="personal-media__viewer" onClose={() => setSelected(undefined)}
        onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
        {selected && (
          <>
            <header><h2>{selected.title}</h2><button type="button" onClick={() => dialog.current?.close()}>Close</button></header>
            <Photo item={selected} key={itemKey(selected.sourceId, selected.path)} />
          </>
        )}
      </dialog>
    </MediaShell>
  );
}

export function PersonalBookPage() {
  const { sourceId } = useParams();
  const [params] = useSearchParams();
  const { snapshot } = usePersonalLibrary();
  const item = snapshot.items.find((entry) => entry.media === "pdf" &&
    entry.sourceId === sourceId && entry.path === params.get("file"));
  return item ? <PersonalBook item={item} key={itemKey(item.sourceId, item.path)} /> :
    <MediaShell title="Open book"><EmptyMedia message="This PDF is unavailable. Reconnect its folder or select another book from Library." /></MediaShell>;
}

function PersonalBook({ item }: { item: LibraryItem }) {
  const { library, snapshot } = usePersonalLibrary();
  const reading = snapshot.preferences.reading[itemKey(item.sourceId, item.path)];
  const [page, setPage] = useState(reading?.page ?? 1);
  const [pageInput, setPageInput] = useState(String(page));
  const [quote, setQuote] = useState("");
  const [error, setError] = useState("");
  const [showQuotes, setShowQuotes] = useState(false);
  const result = usePersonalMedia(item);
  const url = result?.url;
  useEffect(() => {
    if (!url) return;
    const entry = library.getSnapshot().preferences.reading[itemKey(item.sourceId, item.path)];
    try { library.recordReading(item, entry?.page ?? 1); } catch { /* Saving from the reader will surface storage errors. */ }
  }, [item, library, url]);
  useEffect(() => {
    const previous = document.title;
    document.title = item.title;
    return () => { document.title = previous; };
  }, [item.title]);

  function updatePage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = Number(pageInput);
    if (!Number.isSafeInteger(next) || next < 1) return;
    try {
      library.recordReading(item, next);
      setPage(next);
      setError("");
    } catch {
      setError("This browser couldn’t save your reading progress.");
    }
  }

  function saveQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quote.trim()) return;
    try {
      library.recordReading(item, page, quote.trim());
      setQuote("");
      setError("");
    } catch {
      setError("This browser couldn’t save your quote.");
    }
  }

  return (
    <MediaShell title={item.title} controls={url && (
      <div className="personal-media__controls">
        <form onSubmit={updatePage}>
          <label>Page <input type="number" aria-label="Page" min={1} step={1} required value={pageInput}
            onChange={(event) => setPageInput(event.currentTarget.value)} /></label>
          <button type="submit">Save page</button>
        </form>
        <button type="button" onClick={() => setShowQuotes(!showQuotes)} aria-expanded={showQuotes}>Quotes</button>
        <a href={url + "#page=" + page} target="_blank" rel="noreferrer">Open PDF</a>
      </div>
    )}>
      {error && <p role="alert">{error}</p>}
      {url ? (
        <div className="personal-media__reader">
          <iframe title={item.title} src={url + "#page=" + page} />
          {showQuotes && (
            <section aria-label="Saved Quotes" className="personal-media__quotes">
              <form onSubmit={saveQuote}>
                <textarea value={quote} onChange={(event) => setQuote(event.currentTarget.value)}
                  aria-label="Quote" placeholder="Paste a quote…" rows={4} />
                <button type="submit" disabled={!quote.trim()}>Save quote</button>
              </form>
              {reading?.quotes.map((entry) => (
                <article key={entry.id}><blockquote>{entry.text}</blockquote><small>Page {entry.page}</small>
                  <button type="button" onClick={() => {
                    try { library.deleteQuote(item, entry.id); } catch { setError("This browser couldn’t remove the quote."); }
                  }} aria-label="Delete quote"><AppIcon name="trash" size={16} /></button>
                </article>
              ))}
            </section>
          )}
        </div>
      ) : <p role="status">{result?.error || "Opening PDF…"}</p>}
    </MediaShell>
  );
}
