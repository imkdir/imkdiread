import { PdfLoadingSkeleton } from "../components/detail/PdfLoadingSkeleton";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams, useNavigate } from "react-router-dom";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { ProgressBar } from "../components/ProgressBar";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { usePersonalPdf } from "../hooks/usePersonalPdf";
import { DetailActionPanel } from "../components/detail/DetailActionPanel";
import { WorkInfoEditor } from "../components/detail/WorkInfoEditor";
import { PersonalBookInfo } from "../components/detail/PersonalBookInfo";
import { LibraryWorkPicker } from "../components/detail/LibraryWorkPicker";
import { ReaderWorkspace } from "../components/detail/ReaderWorkspace";
import { DropboxFileIcon, FinderButton } from "../components/FinderButton";
import { ReaderFiles } from "../components/detail/ReaderFiles";
import { libraryLocations } from "../services/personalLibrary";
import { personalBookFile } from "../services/personalLibrary";
import { containsPdfPage, personalWorkPrefix, type CatalogueFile, type CatalogueWork, type PersonalWorkActivity } from "../services/personalCatalogue";
import { fetchWorkById, updateWorkAction, updateWorkRating } from "../services/detailPageService";
import { fetchPersonalQuotes, importPersonalQuotes } from "../services/quoteConversationService";
import type { Quote, Work } from "../types";
import { PanelBody, PanelButton, PanelHeader, PanelNavButton, PanelSurface, PanelTableSkeleton } from "../ui/panel";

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
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const workId = personalWorkPrefix + work.id;
  const [bookInfo, setBookInfo] = useState(() => Boolean(location.state?.openBookInfo));
  const [editing, setEditing] = useState(() => Boolean(location.state?.editBookInfo));
  const [choosingFiles, setChoosingFiles] = useState<"local" | "dropbox">();
  const [manualFile, setManualFile] = useState(false);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [quoteError, setQuoteError] = useState("");
  const [activityError, setActivityError] = useState("");
  const quoteRequest = useRef<AbortController | null>(null);
  const { file, key, item, missingAssociation } = personalBookFile(work, snapshot.items, params, snapshot.preferences.reading,
    manualFile ? undefined : initialQuote?.source_association_id);
  const associationId = file?.associationId;
  const reading = snapshot.preferences.reading[key];
  const savedPage = file && reading && reading.progressSavedAt !== null && containsPdfPage(file, reading.page) ? reading.page : undefined;
  const firstPage = file?.pageRange.start ?? 1;
  const page = savedPage ?? firstPage;
  const media = usePersonalMedia(item);
  const url = media?.url;
  const pdf = usePersonalPdf(bookInfo ? media?.blob : undefined);
  const [viewerCount, setViewerCount] = useState<{ key: string; url: string | undefined; count: number }>();
  const actualCount = viewerCount?.key === key && viewerCount.url === url ? viewerCount.count : pdf.pageCount;
  const reportPdfPageCount = useCallback((count: number) => {
    if (Number.isSafeInteger(count) && count > 0) setViewerCount(previous => previous?.key === key && previous.url === url && previous.count === count ? previous : { key, url, count });
  }, [key, url]);
  const progressEnd = file?.pageRange.end === null ? actualCount ?? reading?.progressEnd ?? 0 : Math.min(file?.pageRange.end ?? 0, actualCount ?? Infinity);
  const [canonicalActivity, setCanonicalActivity] = useState<PersonalWorkActivity>();
  useEffect(() => {
    if (!work.catalogueWorkId) return;
    const controller = new AbortController();
    void fetchWorkById(work.catalogueWorkId, controller.signal).then(book => {
      if (!controller.signal.aborted && book) { setCanonicalActivity({ read: book.read, liked: book.liked, shelved: book.shelved, rating: book.rating }); }
    }).catch(() => {});
    return () => controller.abort();
  }, [work.catalogueWorkId]);
  const activity = work.catalogueWorkId ? work.activity ?? canonicalActivity : snapshot.preferences.workActivity[work.id];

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
          library.removeImportedQuotes(work.id, batch);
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
  }, [library, work.id, workId, work.catalogueWorkId]);

  useEffect(() => {
    refreshQuotes();
    return () => quoteRequest.current?.abort();
  }, [refreshQuotes]);

  async function updateActivity(update: PersonalWorkActivity) {
    try {
      if (work.catalogueWorkId) {
        for (const action of ["read", "liked", "shelved"] as const) if (update[action] !== undefined) await updateWorkAction(work.catalogueWorkId, action, Boolean(update[action]));
        if (update.rating !== undefined) await updateWorkRating(work.catalogueWorkId, update.rating ?? 0);
        setCanonicalActivity(current => ({ ...work.activity, ...current, ...update }));
        void library.loadCatalogue();
        setActivityError(""); return;
      }
      library.updateWorkActivity(work.id, update);
      setActivityError("");
    } catch {
      setActivityError("Couldn’t save reading activity.");
    }
  }

  async function saveProgress(nextPage: number, totalPages?: number) {
    if (!item || !file) return false;
    const length = totalPages ?? actualCount ?? (file.pageRange.end === null ? reading?.progressEnd : undefined);
    const end = file.pageRange.end === null ? length ?? 0 : Math.min(file.pageRange.end, length ?? Infinity);
    if (!end || end < file.pageRange.start) return false;
    const lastPage = Math.min(end, length ?? Infinity);
    if (!containsPdfPage(file, nextPage, lastPage)) {
      setActivityError(`Enter a PDF page between ${file.pageRange.start} and ${lastPage}.`);
      return false;
    }
    try {
      if (!library.recordReading(work.id, file.associationId, item, nextPage, lastPage)) {
        setActivityError("This PDF link changed. Open the file again before saving progress.");
        return false;
      }
      if (work.catalogueWorkId && activity?.shelved) {
        // The bookmark is already durable locally. A failed shelf update must not report a failed bookmark.
        void updateWorkAction(work.catalogueWorkId, "shelved", false).catch(() => setActivityError("Reading progress saved, but the shelf could not be updated."));
      }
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

  const requestedPage = params.has("page") ? Number(params.get("page")) : manualFile ? null : initialPage;
  const explicitPage = file && requestedPage !== null && containsPdfPage(file, requestedPage) ? requestedPage : null;
  const viewerPage = explicitPage ?? page;
  const [viewerStart, setViewerStart] = useState<{ url: string; key: string; explicitPage: number | null; page: number }>();
  if (url && (viewerStart?.url !== url || viewerStart.key !== key || viewerStart.explicitPage !== explicitPage)) {
    setViewerStart({ url, key, explicitPage, page: viewerPage });
  }
  const viewerURL = url && viewerStart?.url === url && viewerStart.key === key && viewerStart.explicitPage === explicitPage
    ? url + "#page=" + viewerStart.page : undefined;
  const openingPage = viewerStart?.page;
  useEffect(() => {
    if (!viewerURL || !item || !associationId || openingPage === undefined) return;
    try { library.recordReading(work.id, associationId, item, openingPage); }
    catch { /* Explicit saves surface read-only browser storage. */ }
  }, [associationId, openingPage, item, library, viewerURL, work.id]);
  const locationState = file && snapshot.status[file.sourceId]?.state;
  const checkingLocation = locationState === "checking" || locationState === "scanning";
  const openingMedia = !media?.error && (Boolean(item) || checkingLocation);
  const missingMessage = missingAssociation ? "This PDF link is no longer part of the Work."
    : locationState === "ready" ? "PDF not found in folder." : "Folder unavailable.";
  const sources = libraryLocations(snapshot);
  const kindFor = (sourceId: string) => sources.find((source) => source.id === sourceId)?.kind;
  const localFiles = work.files.filter((entry) => kindFor(entry.sourceId) !== "dropbox" && kindFor(entry.sourceId) !== "dropbox-cloud");
  const dropboxFiles = work.files.filter((entry) => kindFor(entry.sourceId) === "dropbox" || kindFor(entry.sourceId) === "dropbox-cloud");
  const options = choosingFiles === "dropbox" ? dropboxFiles : localFiles;
  const selectedSource = file ? kindFor(file.sourceId) : undefined;
  const selectedDropbox = selectedSource === "dropbox" || selectedSource === "dropbox-cloud";
  const hostedFiles = work.hostedFiles ?? [];
  const fileControls = (work.files.length > 0 || hostedFiles.length > 0) && <section className="detail-action-files" aria-label="PDF sources">
    <div className="detail-action-files__sources">
      {(localFiles.length > 0 || hostedFiles.length > 0) && <FinderButton aria-label="Finder files" title="Finder files" aria-pressed={Boolean(file && !selectedDropbox)} onClick={() => setChoosingFiles("local")} />}
      {dropboxFiles.length > 0 && <button type="button" className="detail-action-files__dropbox" aria-label="Dropbox files" title="Dropbox files" aria-pressed={Boolean(file && selectedDropbox)} onClick={() => setChoosingFiles("dropbox")}><DropboxFileIcon /></button>}
    </div>
  </section>;
  function selectFile(next: CatalogueFile, targetPage?: number) {
    setManualFile(true);
    const query = new URLSearchParams(params);
    query.set("association", next.associationId);
    query.set("location", next.sourceId);
    query.set("file", next.path);
    if (targetPage === undefined) query.delete("page");
    else query.set("page", String(targetPage));
    setParams(query, { replace: true, state: location.state });
  }

  function openHosted(associationId: string, targetPage?: number) {
    const next = hostedFiles.find(entry => entry.id === associationId);
    if (!work.catalogueWorkId || !next || !work.hostedFileUrls?.[next.filename]) return false;
    if (targetPage !== undefined && (targetPage < next.page_start || targetPage > (next.page_end ?? Infinity))) return false;
    navigate(`/work/${encodeURIComponent(work.catalogueWorkId)}?association=${encodeURIComponent(associationId)}${targetPage === undefined ? "" : `&page=${targetPage}`}`);
    return true;
  }
  function selectQuoteAssociation(associationId: string, targetPage: number) {
    const next = work.files.find((entry) => entry.associationId === associationId);
    if (!next) return openHosted(associationId, targetPage);
    if (!containsPdfPage(next, targetPage) || !snapshot.items.some(({ sourceId, path, media }) =>
      media === "pdf" && sourceId === next.sourceId && path === next.path)) return false;
    selectFile(next, targetPage);
    return true;
  }

  return (
    <ReaderWorkspace workId={workId} logicalWorkId={work.catalogueWorkId} title={work.title} quotes={quotes} quoteError={quoteError}
      initialQuoteId={initialQuoteId} initialQuote={initialQuote}
      sourceAssociationId={file?.associationId} onSelectQuoteAssociation={selectQuoteAssociation}
      onSelectQuotePdf={(filename, page) => {
        const matches = hostedFiles.filter(entry => entry.filename === filename && page >= entry.page_start && page <= (entry.page_end ?? Infinity));
        return matches.length === 1 && openHosted(matches[0].id, page);
      }}
      canUsePdfPage={file && ((targetPage, pdfLength) => containsPdfPage(file, targetPage, pdfLength))}
      onPdfPageCount={reportPdfPageCount}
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
      <DetailActionPanel deferCoverFallback coverImageUrl={bookInfo && !editing ? file?.coverUrl || work.coverUrl : undefined} authors={work.authors}
        authorAvatars={work.authorAvatars} authorBios={work.authorBios} authorQuotes={work.authorQuotes}
        tags={work.tags} introduction={work.description}
        progressContent={<ProgressBar key={JSON.stringify([key, file?.pageRange.start, progressEnd])} pageCount={progressEnd} firstPage={file?.pageRange.start}
          currentPage={savedPage && savedPage <= progressEnd ? savedPage : 0} onSavePage={item && progressEnd > 0 ? saveProgress : undefined} />}
        fileControls={fileControls}
        onSearch={(query) => window.dispatchEvent(new CustomEvent("open-search-drawer", { detail: { query } }))}
        isOpen={bookInfo} onToggle={() => setBookInfo((open) => !open)}
        {...activity} error={activityError}
        onToggleAction={(action) => updateActivity({ [action]: !activity?.[action] })}
        onRatingChange={(rating) => updateActivity({ rating })}
        onEdit={() => setEditing(true)}
        editorContent={choosingFiles ? <ReaderFiles files={[...(choosingFiles === "local" ? hostedFiles.map(entry => ({ id: entry.id, name: entry.filename, detail: ["Hosted", entry.volume_index ? `Volume ${entry.volume_index}` : undefined, entry.edition].filter(Boolean).join(" · "), coverUrl: entry.cover_url ?? undefined, startPage: entry.page_start, preview: work.hostedFileUrls?.[entry.filename], unavailable: !work.hostedFileUrls?.[entry.filename] })) : []), ...options.map((entry) => {
          const preview = snapshot.items.find((item) => item.sourceId === entry.sourceId && item.path === entry.path);
          return { id: entry.associationId, name: entry.path.split("/").at(-1) ?? entry.path, detail: [entry.volumeIndex ? `Volume ${entry.volumeIndex}` : undefined, entry.editionLabel, sources.find((source) => source.id === entry.sourceId)?.name].filter(Boolean).join(" · "), coverUrl: entry.coverUrl, startPage: entry.pageRange.start, unavailable: !preview, preview };
        })]} active={bookInfo} library={library}
          showFileCovers selected={file?.associationId} onBack={() => setChoosingFiles(undefined)} onSelect={(id) => {
            const next = options.find(({ associationId }) => associationId === id);
            if (next && id !== file?.associationId) selectFile(next); else if (!next) openHosted(id);
          }} /> : editing && file ? <LibraryWorkPicker key={`${work.id}:${file.associationId}`} source={work} file={file} active={bookInfo} openAssociated onBack={backFromEditor} onOpenReader={backFromEditor} /> : editing && work.catalogueWorkId ? <CanonicalEditor key={work.catalogueWorkId} id={work.catalogueWorkId} active={bookInfo} onBack={backFromEditor} /> : editing ? <PersonalBookInfo work={work} active={bookInfo}
          file={file} pdf={pdf}
          onBack={backFromEditor} onSaved={() => setEditing(false)} /> : undefined}
      />
    </ReaderWorkspace>
  );
}

// Retained, unavailable associations still need a fresh canonical editor, with a
// way back even if the Work request fails. Never reconstruct a private editor.
function CanonicalEditor({ id, active, onBack }: { id: string; active: boolean; onBack: () => void }) {
  const [work, setWork] = useState<Work>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void fetchWorkById(id, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result) setWork(result); else setError("Work not found.");
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t load Work Info."); });
    return () => controller.abort();
  }, [id, attempt]);
  if (work?.id === id) return <WorkInfoEditor work={work} active={active} onBack={onBack} onSaved={onBack} />;
  return <PanelSurface><PanelHeader title="Book Info" leading={<PanelNavButton direction="back" aria-label="Back" onClick={onBack} />} /><PanelBody>{error ? <p role="alert">{error} <PanelButton variant="text" onClick={() => setAttempt(value => value + 1)}>Retry</PanelButton></p> : <PanelTableSkeleton label="Loading Work Info" trailing />}</PanelBody></PanelSurface>;
}
