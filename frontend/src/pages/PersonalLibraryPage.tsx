import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { CatalogueMetadataEditor } from "../components/CatalogueMetadataEditor";
import { LocationConnections } from "../components/LocationConnections";
import { AppIcon } from "../components/AppIcon";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { itemKey, libraryLocations, personalBookLink, type LibraryItem } from "../services/personalLibrary";
import { findCatalogueWork } from "../services/personalCatalogue";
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
          <Link to="/library">Catalogue</Link>
          <Link to="/library?view=locations">Locations</Link>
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
      <p role="status">{scanning ? "Scanning Locations…" : message}</p>
      <button type="button" onClick={openSources}>Manage Locations</button>
    </div>
  );
}

export function PersonalLibraryPage() {
  const { snapshot, library } = usePersonalLibrary();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const browsingFiles = params.get("view") === "locations";
  const managing = params.get("manage") === "1";
  const [query, setQuery] = useState("");
  const [coverMode, setCoverMode] = useState(true);
  const [editing, setEditing] = useState<LibraryItem>();
  const [locationId, setLocationId] = useState("");
  const terms = query.trim().toLocaleLowerCase().split(/\s+/);
  const matches = (fields: string[]) => {
    const content = fields.join(" ").toLocaleLowerCase();
    return terms.every((term) => content.includes(term));
  };
  const sources = libraryLocations(snapshot);
  const files = snapshot.items.filter((item) => item.media === "pdf");
  const available = new Map(files.map((item) => [itemKey(item.sourceId, item.path), item]));
  const catalogued = new Map(snapshot.catalogue.flatMap((work) =>
    work.files.map((file) => [itemKey(file.sourceId, file.path), work] as const)));
  const filenameMatches = files.filter((file) => (!locationId || file.sourceId === locationId) && matches([file.path]));
  const workMatches = snapshot.catalogue.filter((work) => matches([work.title, ...work.authors, ...work.tags, work.description]));
  const scanning = Object.values(snapshot.status).some(({ state }) => state === "scanning");
  const dropboxError = location.state?.dropboxError as string | undefined;

  return (
    <MediaShell title={browsingFiles ? "Locations" : "Catalogue"} controls={
      <div className="personal-media__controls">
        <input aria-label={browsingFiles ? "Find files" : "Find in Catalogue"} placeholder={browsingFiles ? "Find files" : "Find title, author, or tag"}
          type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
        {browsingFiles ? (
          <>
            <select aria-label="Location" value={locationId} onChange={(event) => setLocationId(event.currentTarget.value)}>
              <option value="">All locations</option>
              {sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
            </select>
            <button type="button" aria-expanded={managing} onClick={() => {
              const next = new URLSearchParams(params);
              if (managing) next.delete("manage");
              else next.set("manage", "1");
              setParams(next, { replace: true });
            }}>{managing ? "Hide connections" : "Manage Locations"}</button>
          </>
        ) : (
          <>
            <button type="button" aria-label="Cover view" aria-pressed={coverMode} onClick={() => setCoverMode(true)}><AppIcon name="books-vertical" size={18} /></button>
            <button type="button" aria-label="List view" aria-pressed={!coverMode} onClick={() => setCoverMode(false)}><AppIcon name="list" size={18} /></button>
          </>
        )}
      </div>
    }>
      {snapshot.catalogueError && <p role="alert">{snapshot.catalogueError} <button type="button" onClick={() => void library.loadCatalogue()}>Retry</button></p>}
      {browsingFiles ? (
        <>
          {dropboxError && <p role="alert">{dropboxError}</p>}
          {managing && <LocationConnections />}
          {scanning && <p role="status">Scanning Locations…</p>}
          {filenameMatches.length ? (
            <ul className="catalogue-locations">
              {filenameMatches.map((item) => {
                const key = itemKey(item.sourceId, item.path);
                const work = catalogued.get(key);
                return (
                  <li key={key}>
                    <div><Link to={personalBookLink(item)}>{item.title}</Link>
                      <small>{sources.find((source) => source.id === item.sourceId)?.name} · {item.path}</small>
                      {work && <small>{work.title}</small>}
                    </div>
                    <button type="button" disabled={Boolean(snapshot.catalogueError)} onClick={() => setEditing(item)}>
                      {work ? "Edit metadata" : "Catalogue PDF"}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <EmptyMedia message={query.trim() ? "No PDFs match your search." : "PDFs from connected folders appear here."} />}
        </>
      ) : workMatches.length ? (
        <ul className={coverMode ? "personal-media__grid catalogue-works" : "catalogue-works"}>
          {workMatches.map((work) => {
            const editions = work.files.map((file) => ({ ...file, item: available.get(itemKey(file.sourceId, file.path)) }));
            const open = editions.find((file) => file.item)?.item;
            return (
              <li key={work.id}>
                {coverMode && <span className="personal-media__cover"><AppIcon name="book-closed" size={37} /></span>}
                <div className="catalogue-works__body">
                  <h2>{open ? <Link to={personalBookLink(open)}>{work.title}</Link> : work.title}</h2>
                  {work.authors.length > 0 && <p>{work.authors.join(", ")}</p>}
                  {work.tags.length > 0 && (
                    <div className="catalogue-works__tags" aria-label="Tags">
                      {work.tags.map((tag) => <button key={tag} type="button" onClick={() => setQuery(tag)}>{tag}</button>)}
                    </div>
                  )}
                  {work.description && <p>{work.description}</p>}
                  {editions.length > 0 && (
                    <details>
                      <summary>{editions.length === 1 ? "Edition" : `${editions.length} editions`}</summary>
                      <ul>{editions.map(({ sourceId, path, edition, item }) => (
                        <li key={itemKey(sourceId, path)}>
                          {item ? <Link to={personalBookLink(item)}>{item.title}</Link> : path.split("/").at(-1)}
                          <small>{[edition.publisher, edition.year, edition.language, edition.isbn].filter(Boolean).join(" · ")}</small>
                          {!item && <small>Location unavailable on this device</small>}
                        </li>
                      ))}</ul>
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="personal-media__empty">
          <p>{query.trim() ? "No works match your search." : "Add works to your catalogue from PDFs in Locations."}</p>
          <Link to="/library?view=locations">Browse Locations</Link>
        </div>
      )}
      {editing && <CatalogueMetadataEditor item={editing} onClose={() => setEditing(undefined)} />}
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
  const [showMetadata, setShowMetadata] = useState(false);
  const work = findCatalogueWork(snapshot.catalogue, item);
  const title = work?.title || item.title;
  const result = usePersonalMedia(item);
  const url = result?.url;
  useEffect(() => {
    if (!url) return;
    const entry = library.getSnapshot().preferences.reading[itemKey(item.sourceId, item.path)];
    try { library.recordReading(item, entry?.page ?? 1); } catch { /* Saving from the reader will surface storage errors. */ }
  }, [item, library, url]);
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => { document.title = previous; };
  }, [title]);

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
    <MediaShell title={title} controls={url && (
      <div className="personal-media__controls">
        <form onSubmit={updatePage}>
          <label>Page <input type="number" aria-label="Page" min={1} step={1} required value={pageInput}
            onChange={(event) => setPageInput(event.currentTarget.value)} /></label>
          <button type="submit">Save page</button>
        </form>
        <button type="button" onClick={() => setShowMetadata(true)}>{work ? "Book Info" : "Catalogue PDF"}</button>
        <button type="button" onClick={() => setShowQuotes(!showQuotes)} aria-expanded={showQuotes}>Quotes</button>
        <a href={url + "#page=" + page} target="_blank" rel="noreferrer">Open PDF</a>
      </div>
    )}>
      {error && <p role="alert">{error}</p>}
      {url ? (
        <div className="personal-media__reader">
          <iframe title={title} src={url + "#page=" + page} />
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
      {showMetadata && <CatalogueMetadataEditor item={item} onClose={() => setShowMetadata(false)} />}
    </MediaShell>
  );
}
