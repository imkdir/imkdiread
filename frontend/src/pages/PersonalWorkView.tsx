import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { DetailActionPanel } from "../components/detail/DetailActionPanel";
import { PersonalBookInfo } from "../components/detail/PersonalBookInfo";
import { ReaderWorkspace } from "../components/detail/ReaderWorkspace";
import { personalBookFile } from "../services/personalLibrary";
import { needsCatalogueReview, personalWorkPrefix, type CatalogueWork } from "../services/personalCatalogue";
import { fetchPersonalQuotes, importPersonalQuotes } from "../services/quoteConversationService";
import type { Quote } from "../types";

export function PersonalWorkView({ id }: { id: string }) {
  const { library, snapshot } = usePersonalLibrary();
  const work = snapshot.catalogue.find((entry) => entry.id === id);
  if (!work) {
    const unavailable = snapshot.catalogueReady || Boolean(snapshot.catalogueError);
    return (
      <div className="detail-page">
        <p role="status">{snapshot.catalogueError || (snapshot.catalogueReady ? "This Work is no longer in your catalogue." : "Opening Book Info…")}</p>
        {unavailable && <><button type="button" onClick={() => void library.loadCatalogue()}>Retry</button> <Link to="/">Home</Link></>}
      </div>
    );
  }
  return <PersonalReader work={work} key={work.id} />;
}

function PersonalReader({ work }: { work: CatalogueWork }) {
  const { library, snapshot } = usePersonalLibrary();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const workId = personalWorkPrefix + work.id;
  const pending = needsCatalogueReview(work);
  const [bookInfo, setBookInfo] = useState(() => Boolean(location.state?.openBookInfo) || pending);
  const [editing, setEditing] = useState(pending);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [quoteError, setQuoteError] = useState("");
  const quoteRequest = useRef<AbortController | null>(null);
  const { file, key, item } = personalBookFile(work, snapshot.items, params);
  const page = snapshot.preferences.reading[key]?.page ?? 1;
  const media = usePersonalMedia(item);
  const url = media?.url;
  const cover = usePersonalImage(bookInfo && !editing ? work.coverUrl : undefined);

  const refreshQuotes = useCallback(() => {
    quoteRequest.current?.abort();
    const controller = new AbortController();
    quoteRequest.current = controller;
    const { signal } = controller;
    void (async () => {
      let importError = "";
      try {
        const local = library.localQuotes(work.id).reverse();
        for (let start = 0; start < local.length; start += 50) {
          const batch = local.slice(start, start + 50);
          await importPersonalQuotes(workId, batch, signal);
          signal.throwIfAborted();
          library.removeImportedQuotes(work.id, batch.map(({ id }) => id));
        }
      } catch (cause) {
        if (signal.aborted) return;
        importError = cause instanceof Error ? cause.message : "Couldn’t import your local quotes.";
      }
      try {
        const saved = await fetchPersonalQuotes(workId, signal);
        if (!signal.aborted) {
          setQuotes(saved);
          setQuoteError(importError);
        }
      } catch (cause) {
        if (!signal.aborted) setQuoteError(cause instanceof Error ? cause.message : "Couldn’t load quotes.");
      }
    })();
  }, [library, work.id, workId]);

  useEffect(() => {
    refreshQuotes();
    return () => quoteRequest.current?.abort();
  }, [refreshQuotes]);

  useEffect(() => {
    if (!url || !item) return;
    try { library.recordReading(item, library.getSnapshot().preferences.reading[key]?.page ?? 1); }
    catch { /* Explicit saves surface read-only browser storage. */ }
  }, [item, key, library, url]);

  function backFromEditor() {
    if (location.state?.catalogueReview && pending) {
      window.dispatchEvent(new Event("open-reader-inbox"));
      if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
      else navigate("/", { replace: true, state: { openInbox: true } });
      return;
    }
    setEditing(false);
  }

  const viewerURL = url ? url + "#page=" + page : undefined;
  const locationState = file && snapshot.status[file.sourceId]?.state;
  const missingMessage = locationState === "ready" ? "This PDF was not found in its Location."
    : locationState === "checking" || locationState === "scanning" ? "Checking this PDF’s Location…"
    : "This PDF’s location is unavailable.";
  const fileControls = file && work.files.length > 1 ? (
    <label className="personal-book-file"><span>PDF</span>
      <select value={work.files.indexOf(file)} onChange={(event) => {
        const next = work.files[Number(event.currentTarget.value)];
        const query = new URLSearchParams(params);
        query.set("location", next.sourceId);
        query.set("file", next.path);
        setParams(query, { replace: true, state: location.state });
      }}>
        {work.files.map((entry, index) => <option key={entry.sourceId + "/" + entry.path} value={index}>{entry.path.split("/").at(-1)}</option>)}
      </select>
    </label>
  ) : null;

  return (
    <ReaderWorkspace workId={workId} title={work.title} quotes={quotes} quoteError={quoteError}
      onQuotesChanged={refreshQuotes} viewerUrl={viewerURL} closeBookInfo={bookInfo ? () => setBookInfo(false) : undefined}
      emptyViewer={<>
        <p>{media?.error ?? (item ? "Opening PDF…" : missingMessage)}</p>
        {media?.error && <button type="button" onClick={media.retry}>Retry</button>}
        {(!item || media?.error) && <button type="button" onClick={() => window.dispatchEvent(new Event("open-reader-sources"))}>Open Locations</button>}
      </>}>
      <DetailActionPanel title={work.title} coverImageUrl={cover} authors={work.authors}
        tags={work.tags} introduction={work.description} progressContent={item && <span>Page {page}</span>}
        fileControls={fileControls}
        onSearch={(query) => window.dispatchEvent(new CustomEvent("open-search-drawer", { detail: { query } }))}
        isOpen={bookInfo} onToggle={() => setBookInfo((open) => !open)}
        onEdit={() => setEditing(true)}
        editorContent={editing ? <PersonalBookInfo work={work} active={bookInfo}
          onBack={backFromEditor} onSaved={() => setEditing(false)} /> : undefined}
      />
    </ReaderWorkspace>
  );
}
