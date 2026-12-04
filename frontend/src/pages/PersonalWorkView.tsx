import { PdfLoadingSkeleton } from "../components/detail/PdfLoadingSkeleton";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { ProgressBar } from "../components/ProgressBar";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { usePersonalPdf } from "../hooks/usePersonalPdf";
import { DetailActionPanel } from "../components/detail/DetailActionPanel";
import { PersonalBookInfo } from "../components/detail/PersonalBookInfo";
import { ReaderWorkspace } from "../components/detail/ReaderWorkspace";
import { DropboxFileIcon, FinderButton } from "../components/FinderButton";
import { ReaderFiles } from "../components/detail/ReaderFiles";
import { libraryLocations } from "../services/personalLibrary";
import { personalBookFile } from "../services/personalLibrary";
import { personalWorkPrefix, type CatalogueWork, type PersonalWorkActivity } from "../services/personalCatalogue";
import { fetchPersonalQuotes, importPersonalQuotes } from "../services/quoteConversationService";
import type { Quote } from "../types";

export function PersonalWorkView({
  id,
  initialQuoteId = null,
  initialQuote = null,
  initialPage = null,
}: {
  id: string;
  initialQuoteId?: number | null;
  initialQuote?: Quote | null;
  initialPage?: number | null;
}) {
  const { library, snapshot } = usePersonalLibrary();
  const work = snapshot.catalogue.find((entry) => entry.id === id);
  if (!work) {
    const unavailable = snapshot.catalogueReady || Boolean(snapshot.catalogueError);
    if (!unavailable) return <div className="detail-page detail-page--reader"><PdfLoadingSkeleton label="Opening Book Info" /></div>;
    return (
      <div className="detail-page detail-reader-error">
        <p role="status">{snapshot.catalogueError || "This book isn’t in your library."}</p>
        {unavailable && <><button type="button" onClick={() => void library.loadCatalogue()}>Retry</button> <Link to="/">Home</Link></>}
      </div>
    );
  }
  return <PersonalReader work={work} key={work.id} initialQuoteId={initialQuoteId} initialQuote={initialQuote} initialPage={initialPage} />;
}

function PersonalReader({
  work,
  initialQuoteId = null,
  initialQuote = null,
  initialPage = null,
}: {
  work: CatalogueWork;
  initialQuoteId?: number | null;
  initialQuote?: Quote | null;
  initialPage?: number | null;
}) {
  const { library, snapshot } = usePersonalLibrary();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const workId = personalWorkPrefix + work.id;
  const [bookInfo, setBookInfo] = useState(() => Boolean(location.state?.openBookInfo));
  const [editing, setEditing] = useState(false);
  const [choosingFiles, setChoosingFiles] = useState<"local" | "dropbox">();
  const [manualFile, setManualFile] = useState(false);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [quoteError, setQuoteError] = useState("");
  const [activityError, setActivityError] = useState("");
  const quoteRequest = useRef<AbortController | null>(null);
  const { file, key, item } = personalBookFile(work, snapshot.items, params, snapshot.preferences.reading);
  const reading = snapshot.preferences.reading[key];
  const savedPage = reading && reading.progressSavedAt !== null && reading.page > 0 ? reading.page : undefined;
  const page = savedPage ?? work.pageOne ?? 1;
  const media = usePersonalMedia(item);
  const url = media?.url;
  const pdf = usePersonalPdf(bookInfo ? media?.blob : undefined);
  const pageCount = work.pageCount ?? pdf.pageCount ?? 0;
  const activity = snapshot.preferences.workActivity[work.id];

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
        importError = cause instanceof Error ? cause.message : "Couldn’t import local quotes.";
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
    const entry = library.getSnapshot().preferences.reading[key];
    const openingPage = entry && entry.progressSavedAt !== null && entry.page > 0 ? entry.page : work.pageOne ?? 1;
    try { library.recordReading(item, openingPage); }
    catch { /* Explicit saves surface read-only browser storage. */ }
  }, [item, key, library, url, work.pageOne]);

  function updateActivity(update: PersonalWorkActivity) {
    try {
      library.updateWorkActivity(work.id, update);
      setActivityError("");
    } catch {
      setActivityError("Couldn’t save reading activity.");
    }
  }

  async function saveProgress(nextPage: number, totalPages?: number) {
    const total = pageCount || totalPages || 0;
    if (!item || !total) return false;
    if (!Number.isSafeInteger(nextPage) || nextPage < 1 || nextPage > total) {
      setActivityError(`Enter a page between 1 and ${total}.`);
      return false;
    }
    try {
      library.recordReading(item, nextPage, undefined, total);
      setActivityError("");
      return true;
    } catch {
      setActivityError("Couldn’t save reading progress.");
      return false;
    }
  }

  function backFromEditor() {
    setEditing(false);
  }

  const explicitPage = manualFile ? null : initialPage;
  const viewerPage = explicitPage && explicitPage > 0 ? explicitPage : page;
  const [viewerStart, setViewerStart] = useState<{ url: string; key: string; explicitPage: number | null; page: number }>();
  if (url && (viewerStart?.url !== url || viewerStart.key !== key || viewerStart.explicitPage !== explicitPage)) {
    setViewerStart({ url, key, explicitPage, page: viewerPage });
  }
  const viewerURL = url && viewerStart?.url === url && viewerStart.key === key && viewerStart.explicitPage === explicitPage
    ? url + "#page=" + viewerStart.page : undefined;
  const locationState = file && snapshot.status[file.sourceId]?.state;
  const checkingLocation = locationState === "checking" || locationState === "scanning";
  const openingMedia = !media?.error && (Boolean(item) || checkingLocation);
  const missingMessage = locationState === "ready" ? "PDF not found in folder." : "Folder unavailable.";
  const sources = libraryLocations(snapshot);
  const kindFor = (sourceId: string) => sources.find((source) => source.id === sourceId)?.kind;
  const fileId = (entry: typeof work.files[number]) => JSON.stringify([entry.sourceId, entry.path]);
  const localFiles = work.files.filter((entry) => kindFor(entry.sourceId) !== "dropbox" && kindFor(entry.sourceId) !== "dropbox-cloud");
  const dropboxFiles = work.files.filter((entry) => kindFor(entry.sourceId) === "dropbox" || kindFor(entry.sourceId) === "dropbox-cloud");
  const options = choosingFiles === "dropbox" ? dropboxFiles : localFiles;
  const selectedSource = file ? kindFor(file.sourceId) : undefined;
  const selectedDropbox = selectedSource === "dropbox" || selectedSource === "dropbox-cloud";
  const fileControls = work.files.length > 0 && <section className="detail-action-files" aria-label="PDF sources">
    <div className="detail-action-files__sources">
      {localFiles.length > 0 && <FinderButton aria-label="Finder files" title="Finder files" aria-pressed={Boolean(file && !selectedDropbox)} onClick={() => setChoosingFiles("local")} />}
      {dropboxFiles.length > 0 && <button type="button" className="detail-action-files__dropbox" aria-label="Dropbox files" title="Dropbox files" aria-pressed={Boolean(file && selectedDropbox)} onClick={() => setChoosingFiles("dropbox")}><DropboxFileIcon /></button>}
    </div>
  </section>;
  function selectFile(id: string) {
    const next = options.find((entry) => fileId(entry) === id);
    if (!next) return;
    if (file && fileId(file) === id) return;
    setManualFile(true);
    const query = new URLSearchParams(params);
    query.set("location", next.sourceId);
    query.set("file", next.path);
    setParams(query, { replace: true, state: location.state });
  }

  return (
    <ReaderWorkspace workId={workId} title={work.title} quotes={quotes} quoteError={quoteError}
      initialQuoteId={initialQuoteId} initialQuote={initialQuote}
      savedPage={savedPage ?? null}
      onSaveProgressPage={item ? saveProgress : undefined}
      onQuotesChanged={refreshQuotes} viewerUrl={viewerURL} viewerBlob={media?.blob} closeBookInfo={bookInfo ? () => setBookInfo(false) : undefined}
      emptyViewer={openingMedia ? <>
        <PdfLoadingSkeleton label={checkingLocation && !item ? "Checking folder" : "Opening PDF"} />
        {!item && <button type="button" onClick={() => window.dispatchEvent(new Event("open-reader-sources"))}>Folders</button>}
      </> : <>
        <p>{media?.error ?? missingMessage}</p>
        {media?.error && <button type="button" onClick={media.retry}>Retry</button>}
        {(!item || media?.error) && <button type="button" onClick={() => window.dispatchEvent(new Event("open-reader-sources"))}>Folders</button>}
      </>}>
      <DetailActionPanel deferCoverFallback coverImageUrl={bookInfo && !editing ? work.coverUrl : undefined} authors={work.authors}
        authorAvatars={work.authorAvatars} authorBios={work.authorBios} authorQuotes={work.authorQuotes}
        tags={work.tags} introduction={work.description}
        progressContent={<ProgressBar key={key} pageCount={pageCount}
          currentPage={Math.min(savedPage ?? 0, pageCount)} onSavePage={item ? saveProgress : undefined} />}
        fileControls={fileControls}
        onSearch={(query) => window.dispatchEvent(new CustomEvent("open-search-drawer", { detail: { query } }))}
        isOpen={bookInfo} onToggle={() => setBookInfo((open) => !open)}
        {...activity} error={activityError}
        onToggleAction={(action) => updateActivity({ [action]: !activity?.[action] })}
        onRatingChange={(rating) => updateActivity({ rating })}
        onEdit={() => setEditing(true)}
        editorContent={choosingFiles ? <ReaderFiles files={options.map((entry) => {
          const preview = snapshot.items.find((item) => item.sourceId === entry.sourceId && item.path === entry.path);
          return { id: fileId(entry), name: entry.path.split("/").at(-1) ?? entry.path, detail: sources.find((source) => source.id === entry.sourceId)?.name, unavailable: !preview, preview };
        })} active={bookInfo} library={library}
          selected={file ? fileId(file) : undefined} onBack={() => setChoosingFiles(undefined)} onSelect={selectFile} /> : editing ? <PersonalBookInfo work={work} active={bookInfo}
          file={file} pdf={pdf}
          onBack={backFromEditor} onSaved={() => setEditing(false)} /> : undefined}
      />
    </ReaderWorkspace>
  );
}
