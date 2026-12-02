import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { BookInfoPanel } from "../components/detail/DetailActionPanel";
import { PersonalBookInfo } from "../components/detail/PersonalBookInfo";
import { FocusGuide } from "../components/detail/FocusGuide";
import { ReaderSlidePanel } from "../components/ReaderEdgeBookmarks";
import { itemKey } from "../services/personalLibrary";
import { needsCatalogueReview, type CatalogueFile, type CatalogueWork } from "../services/personalCatalogue";

export function PersonalWorkView({ id }: { id: string }) {
  const { snapshot } = usePersonalLibrary();
  const work = snapshot.catalogue.find((entry) => entry.id === id);
  if (!work) return (
    <div className="detail-page">
      <p role="status">{snapshot.catalogueError || (snapshot.catalogueReady ? "Work not found." : "Opening Book Info…")}</p>
      {snapshot.catalogueReady && <Link to="/">Home</Link>}
    </div>
  );
  return <PersonalReader work={work} key={work.id} />;
}

function PersonalReader({ work }: { work: CatalogueWork }) {
  const { library, snapshot } = usePersonalLibrary();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [bookInfo, setBookInfo] = useState(() => Boolean(location.state?.openBookInfo) || needsCatalogueReview(work));
  const [quotes, setQuotes] = useState(false);
  const [quote, setQuote] = useState("");
  const [error, setError] = useState("");
  const viewer = useRef<HTMLDivElement>(null);
  const available = new Map(snapshot.items.filter(({ media }) => media === "pdf")
    .map((item) => [itemKey(item.sourceId, item.path), item]));
  const file = work.files.find((entry) => entry.sourceId === params.get("location") && entry.path === params.get("file"))
    ?? work.files.find((entry) => available.has(itemKey(entry.sourceId, entry.path))) ?? work.files[0];
  const key = file ? itemKey(file.sourceId, file.path) : "";
  const item = available.get(key);
  const current = snapshot.preferences.reading[key];
  const [savedPage, setSavedPage] = useState<{ key: string; number: number }>();
  const page = savedPage?.key === key ? savedPage.number : current?.page ?? 1;
  const media = usePersonalMedia(item);
  const url = media?.url;

  useEffect(() => {
    const prior = document.title;
    document.title = work.title;
    return () => { document.title = prior; };
  }, [work.title]);

  useEffect(() => {
    if (!url || !item) return;
    try { library.recordReading(item, library.getSnapshot().preferences.reading[key]?.page ?? 1); }
    catch { /* Explicit saves surface read-only browser storage. */ }
  }, [item, key, library, url]);

  useEffect(() => {
    const pane = viewer.current;
    if (!pane) return;
    const css = document.documentElement.style;
    const measure = () => {
      const rect = pane.getBoundingClientRect();
      css.setProperty("--reader-viewer-right", window.innerWidth - rect.right + "px");
      css.setProperty("--reader-viewer-top", rect.top + "px");
      css.setProperty("--reader-viewer-height", rect.height + "px");
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      for (const property of ["--reader-viewer-right", "--reader-viewer-top", "--reader-viewer-height"]) css.removeProperty(property);
    };
  }, []);

  useEffect(() => {
    const escape = (event: Event) => {
      if (bookInfo) setBookInfo(false);
      else if (quotes) setQuotes(false);
      else if (!url) return;
      event.preventDefault();
    };
    window.addEventListener("app-escape", escape);
    return () => window.removeEventListener("app-escape", escape);
  }, [bookInfo, quotes, url]);

  function chooseFile(next: CatalogueFile) {
    setParams(new URLSearchParams({ location: next.sourceId, file: next.path }), { replace: true });
  }

  return (
    <div className="detail-page detail-page--reader">
      <div className="detail-split-view-container detail-split-view-container--reading">
        <div className="detail-pdf-viewer-pane" ref={viewer}>
          {url ? (
            <FocusGuide><iframe title={work.title} src={url + "#page=" + page}
              width="100%" height="100%" className="detail-pdf-iframe" /></FocusGuide>
          ) : (
            <div className="detail-pdf-placeholder">
              <p>{media?.error ?? (item ? "Opening PDF…" : "This PDF’s location is unavailable.")}</p>
              {!item && <button type="button" onClick={() => window.dispatchEvent(new Event("open-reader-sources"))}>Open Locations</button>}
            </div>
          )}
        </div>
      </div>
      <BookInfoPanel isOpen={bookInfo} onToggle={() => setBookInfo((open) => !open)}>
        <PersonalBookInfo work={work} file={file} item={item} onEdition={chooseFile} key={key} progress={item && url && (
          <footer key={key + page}>
            <label>Page<input type="number" min={1} defaultValue={page} name="pdfPage" /></label>
            <button type="button" onClick={(event) => {
              const input = event.currentTarget.parentElement?.querySelector("input");
              const value = Number(input?.value);
              if (!Number.isSafeInteger(value) || value < 1) return;
              try { library.recordReading(item, value); setSavedPage({ key, number: value }); }
              catch { setError("Couldn’t save the reading page."); }
            }}>Save page</button>
            <a href={url + "#page=" + page} target="_blank" rel="noreferrer">Open PDF</a>
          </footer>
        )} />
        {error && <p role="alert">{error}</p>}
      </BookInfoPanel>
      {item && <ReaderSlidePanel kind="quotes" mode={quotes ? "open" : "closed"} onToggle={() => setQuotes((open) => !open)}>
        <div className="reader-panel-surface personal-quotes">
          <form onSubmit={(event) => {
            event.preventDefault();
            if (!quote.trim()) return;
            try { library.recordReading(item, page, quote.trim()); setQuote(""); }
            catch { setError("Couldn’t save this quote."); }
          }}>
            <textarea aria-label="Quote" rows={4} placeholder="Paste a quote…" value={quote} onChange={(event) => setQuote(event.currentTarget.value)} />
            <button type="submit" disabled={!quote.trim()}>Save quote</button>
          </form>
          {current?.quotes.map(({ id, text, page }) => <article key={id}><blockquote>{text}</blockquote>
            <small>Page {page}</small>
            <button type="button" aria-label="Delete quote" onClick={() => {
              try { library.deleteQuote(item, id); } catch { setError("Couldn’t remove this quote."); }
            }}>Delete</button>
          </article>)}
          {error && <p role="alert">{error}</p>}
        </div>
      </ReaderSlidePanel>}
    </div>
  );
}
