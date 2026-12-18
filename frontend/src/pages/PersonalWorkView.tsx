import { acquireMutationResources, membershipResources } from "../application/mutationAdmission";
import type { PersonalWorkActivity } from "../domain/readingHistory";
import type { CatalogueWork } from "../application/catalogueRecords";
import type { CatalogueFile } from "../domain/catalogue";
import { personalReaderId } from "../../../shared/readerIdentity.mjs";
import { containsReadingPage, hostedReadingRange, isReadingRange, readerProgressRange } from "../../../shared/readingRange.mjs";
import { publicationCoverSources, publicationPresentation, quotePublicationLabel, readerFileBibliography } from "../utils/filePresentation";
import { PdfLoadingSkeleton } from "../ui/pdf";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearchParams, useNavigate } from "react-router-dom";
import { createAccountController, isCurrentAccountScope } from "../application/accountScope";
import { invalidateQueries, queryRevision } from "../application/queryInvalidation";
import { QueryLifecycle } from "../application/queryLifecycle";
import { useAuth } from "../components/AuthContext";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { ProgressBar } from "../ui/publication";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { useWorkInfoNavigation } from "../hooks/useWorkInfoNavigation";
import { usePdfPageCount } from "../hooks/usePdfPageCount";
import { DetailActionPanel } from "../components/detail/DetailActionPanel";
import { WorkInfoEditor } from "../components/detail/WorkInfoEditor";
import { PersonalBookInfo } from "../components/detail/PersonalBookInfo";
import { LibraryWorkPicker } from "../components/detail/LibraryWorkPicker";
import { ReaderWorkspace } from "../components/detail/ReaderWorkspace";
import { FinderIcon } from "../components/FinderButton";
import { ReaderFiles } from "../components/detail/ReaderFiles";
import { personalBookFile, personalBookmarkPages } from "../services/personalLibrary";
import { acknowledgedCatalogueWork, personalAPI } from "../services/personalCatalogue";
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
    if (!unavailable) return <div className="detail-page detail-page--reader"><PdfLoadingSkeleton label="Opening Work Info" /></div>;
    return (
      <div className="detail-page detail-reader-error">
        <p role="status">{snapshot.catalogueError || "This book isn’t in your library."}</p>
        {unavailable && <><PanelButton variant="bordered" size="sm" onClick={() => void library.loadCatalogue()}>Retry</PanelButton> <Link to="/">Home</Link></>}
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
  const { scope } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const workId = personalReaderId(work.id);
  const inspector = useWorkInfoNavigation({ allowEditIntent: true });
  const bookInfo = inspector.isOpen;
  const editing = inspector.page === "editor";
  const choosingFiles = inspector.page === "files";
  const [manualFile, setManualFile] = useState(false);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [quoteError, setQuoteError] = useState("");
  const [activityError, setActivityError] = useState("");
  const { file, key, item, missingAssociation } = personalBookFile(work, snapshot.items, params, snapshot.preferences.reading,
    manualFile ? undefined : initialQuote?.source_association_id);
  const associationId = file?.associationId;
  const reading = snapshot.preferences.reading[key];
  const savedPage = file && reading && reading.progressSavedAt !== null && (reading.progressEnd === undefined || (Number.isSafeInteger(reading.progressEnd) && reading.progressEnd >= reading.page)) && containsReadingPage(file.pageRange, reading.page) ? reading.page : undefined;
  const firstPage = file?.pageRange.start ?? 1;
  const page = savedPage ?? firstPage;
  const media = usePersonalMedia(item);
  const url = media?.url;
  const [viewerCount, setViewerCount] = useState<{ key: string; url: string | undefined; count: number }>();
  const [fallbackMedia, setFallbackMedia] = useState<string>();
  const reportBuiltinFallback = useCallback(() => { if (url) setFallbackMedia(url); }, [url]);
  const readerCount = viewerCount?.key === key && viewerCount.url === url ? viewerCount.count : undefined;
  // PDF.js already parses the document. Only the browser's opaque PDF viewer
  // needs a separate count probe, and only when that count is not yet known.
  const builtin = snapshot.preferences.pdfViewer === "builtin" || (url !== undefined && fallbackMedia === url);
  const pdf = usePdfPageCount(bookInfo && builtin && readerCount === undefined && media?.blob ? item ?? media.blob : undefined, undefined, media?.blob);
  const reportPdfPageCount = useCallback((count: number) => {
    if (Number.isSafeInteger(count) && count > 0) setViewerCount(previous => previous?.key === key && previous.url === url && previous.count === count ? previous : { key, url, count });
  }, [key, url]);
  const pdfLength = readerCount ?? pdf.pageCount;
  const progressRange = file && pdfLength !== undefined ? readerProgressRange(file.pageRange, pdfLength) : undefined;
  const progressEnd = progressRange?.end ?? 0;
  const [canonicalArtwork, setCanonicalArtwork] = useState<{ workId: string; url: string | null }>();
  const [canonicalActivity, setCanonicalActivity] = useState<PersonalWorkActivity>();
  useEffect(() => {
    const id = work.catalogueWorkId;
    if (!id) return;
    let current: AbortController | undefined;
    const refresh = () => {
      current?.abort();
      const controller = new AbortController();
      current = controller;
      void fetchWorkById(id, controller.signal).then(book => {
        if (!controller.signal.aborted && book) {
          setCanonicalActivity({ read: book.read, liked: book.liked, shelved: book.shelved, rating: book.rating });
          setCanonicalArtwork({ workId: book.id, url: book.artwork_url ?? null });
        }
      }).catch(() => {});
    };
    refresh();
    const unsubscribe = queryRevision(scope, "readerWork").subscribe(refresh);
    return () => { unsubscribe(); current?.abort(); };
  }, [scope, work.catalogueWorkId]);
  const activity = work.catalogueWorkId ? work.activity ?? canonicalActivity : snapshot.preferences.workActivity[work.id];

  // Import and acknowledgement precede the ordinary query, but are not
  // inside its retry loop. A refresh during import joins the reconciliation;
  // a refresh during retrieval invalidates the outstanding read.
  const quoteOwner = useMemo(() => {
    let active = false;
    let importFlight: AbortController | undefined;
    let importError = "";
    // A catalogue relink retires the prior import/read owner even when the
    // personal reader ID remains the same.
    const query = new QueryLifecycle({
      scope, key: JSON.stringify(["personalQuotes", workId, work.catalogueWorkId]), isActive: () => active,
      retrieve: signal => fetchPersonalQuotes(workId, signal),
      publish: saved => { setQuotes(saved); setQuoteError(importError); },
      publishError: cause => setQuoteError(cause instanceof Error ? cause.message : "Couldn’t load quotes."),
    });
    return {
      activate() { active = true; },
      invalidateRead() {
        // A committed change can revalidate the projection, never initiate import.
        // The import owner already performs a trailing read when it settles.
        if (active && !importFlight && isCurrentAccountScope(scope)) void query.refresh();
      },
      refresh() {
        if (!active || !isCurrentAccountScope(scope) || importFlight) return;
        const local = library.localQuotes(work.id).reverse();
        if (!local.length) { importError = ""; void query.refresh(); return; }
        query.cancel();
        const controller = createAccountController(scope);
        importFlight = controller;
        const { signal } = controller;
        importError = "";
        void (async () => {
          try {
            for (let start = 0; start < local.length; start += 50) {
              const batch = local.slice(start, start + 50);
              signal.throwIfAborted();
              await importPersonalQuotes(workId, work.id, batch, signal, () => library.removeImportedQuotes(work.id, batch));
            }
          } catch (cause) {
            if (!signal.aborted) importError = cause instanceof Error ? cause.message : "Couldn’t import local quotes.";
          } finally {
            if (importFlight === controller) {
              importFlight = undefined;
              if (!signal.aborted && isCurrentAccountScope(scope)) void query.refresh();
            }
            controller.abort();
          }
        })();
      },
      cancel() {
        active = false;
        const controller = importFlight;
        importFlight = undefined;
        controller?.abort();
        query.cancel();
      },
    };
  }, [library, work.id, workId, work.catalogueWorkId, scope]);

  const refreshQuotes = quoteOwner.refresh;
  useLayoutEffect(() => {
    quoteOwner.activate();
    const unsubscribe = queryRevision(scope, "readerQuotes").subscribe(quoteOwner.invalidateRead);
    refreshQuotes();
    return () => { unsubscribe(); quoteOwner.cancel(); };
  }, [refreshQuotes, quoteOwner, scope]);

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

  async function saveProgress(nextPage: number) {
    if (!item || !file || !progressRange || !progressEnd) return false;
    if (!containsReadingPage(progressRange, nextPage) || nextPage > (pdfLength ?? Infinity)) {
      setActivityError(`Enter a reading page between ${file.pageRange.start} and ${Math.min(progressEnd, pdfLength ?? Infinity)}.`);
      return false;
    }
    try {
      if (!library.recordReading(work.id, file.associationId, item, nextPage, true, pdfLength)) {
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

  const requestedPage = params.has("page") ? Number(params.get("page")) : manualFile ? null : initialPage;
  const explicitPage = file && requestedPage !== null && containsReadingPage(file.pageRange, requestedPage) ? requestedPage : null;
  const viewerPage = explicitPage ?? page;
  const [viewerStart, setViewerStart] = useState<{ url: string; key: string; explicitPage: number | null; page: number }>();
  if (url && (viewerStart?.url !== url || viewerStart.key !== key || viewerStart.explicitPage !== explicitPage)) {
    setViewerStart({ url, key, explicitPage, page: viewerPage });
  }
  const viewerURL = url && viewerStart?.url === url && viewerStart.key === key && viewerStart.explicitPage === explicitPage
    ? url + "#page=" + viewerStart.page : undefined;
  const openingPage = viewerStart?.page;
  const recordedOpening = useRef<string | null>(null);
  useEffect(() => {
    if (!viewerURL || !item || !associationId || openingPage === undefined) return;
    // Metadata-only changes may recreate the URL or starting page, but are
    // not another opening of this selected association/physical file.
    const openingKey = JSON.stringify([work.id, associationId, item.sourceId, item.path]);
    if (recordedOpening.current === openingKey) return;
    try { if (library.recordReading(work.id, associationId, item, openingPage)) recordedOpening.current = openingKey; }
    catch { /* Explicit saves surface read-only browser storage. */ }
  }, [associationId, openingPage, item, library, viewerURL, work.id]);
  const locationState = file && snapshot.status[file.sourceId]?.state;
  const checkingLocation = locationState === "checking" || locationState === "scanning";
  const openingMedia = !media?.error && (Boolean(item) || checkingLocation);
  const missingMessage = missingAssociation ? "This PDF link is no longer part of the Work."
    : locationState === "ready" ? "PDF not found in folder." : "Folder unavailable.";
  const options = work.files;
  const hostedFiles = work.hostedFiles ?? [];
  const fileControls = (options.length > 0 || hostedFiles.length > 0) && <PanelButton variant="icon" aria-label="Files" title="Files" onClick={inspector.showFiles}><FinderIcon /></PanelButton>;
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
    if (targetPage !== undefined && !containsReadingPage(hostedReadingRange(next), targetPage)) return false;
    navigate(`/work/${encodeURIComponent(work.catalogueWorkId)}?association=${encodeURIComponent(associationId)}${targetPage === undefined ? "" : `&page=${targetPage}`}`);
    return true;
  }
  function selectQuoteAssociation(associationId: string, targetPage: number) {
    const next = work.files.find((entry) => entry.associationId === associationId);
    if (!next) return openHosted(associationId, targetPage);
    if (!containsReadingPage(next.pageRange, targetPage) || !snapshot.items.some(({ sourceId, path, media }) =>
      media === "pdf" && sourceId === next.sourceId && path === next.path)) return false;
    selectFile(next, targetPage);
    return true;
  }

  const publication = publicationPresentation({ ...work, introduction: work.description }, file);
  const cover = bookInfo && !editing ? publicationCoverSources(file?.coverUrl, work.coverUrl) : undefined;

  return (
    <ReaderWorkspace workId={workId} logicalWorkId={work.catalogueWorkId} title={publication.title} subtitle={publication.subtitle} artworkUrl={canonicalArtwork?.workId === work.catalogueWorkId ? canonicalArtwork?.url : undefined} quotes={quotes}
      bookLeafContent={{ title: publication.title, authors: publication.authors, translators: publication.translators, editors: publication.editors, tags: work.tags, onSearch: query => window.dispatchEvent(new CustomEvent("open-search-drawer", { detail: { query } })), introduction: publication.introduction, cover: file?.coverUrl, fallbackCover: work.coverUrl }}
      quotePublication={(quote) => quotePublicationLabel(work, quote, hostedFiles, work.files)} quoteError={quoteError}
      initialQuoteId={initialQuoteId} initialQuote={initialQuote}
      hostedQuoteSources={Object.fromEntries(Object.entries(work.hostedFileUrls ?? {}).map(([filename, url]) => [filename, { url }]))}
      sourceAssociationId={file?.associationId} onSelectQuoteAssociation={selectQuoteAssociation}
      onSelectQuotePdf={(filename, page) => {
        const matches = hostedFiles.filter(entry => entry.filename === filename && containsReadingPage(hostedReadingRange(entry), page));
        return matches.length === 1 && openHosted(matches[0].id, page);
      }}
      pageOne={file && (file.pageOneMarked ?? Number(file.pageRange.start !== 1)) === 1 ? file.pageRange.start : null}
      onSetPageOne={file ? async (page) => {
        const current = library.getSnapshot().catalogue.find(entry => entry.id === work.id);
        const selected = current?.files.find(entry => entry.associationId === file.associationId);
        if (!current || !selected) throw new Error("File Info is unavailable.");
        const start = page ?? 1;
        if (!isReadingRange({ start, end: selected.pageRange.end })) throw new Error("Page One must be within the file’s reading range end.");
        const release = acquireMutationResources(scope, membershipResources(current.id, current.catalogueWorkId));
        if (!release) throw new Error("Another change to this Library Work is in progress.");
        try {
          const catalogueWork = acknowledgedCatalogueWork(await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/works/${encodeURIComponent(current.id)}/files/${encodeURIComponent(selected.associationId)}`, {
            method: "PUT", signal: scope.signal, body: JSON.stringify({ revision: current.revision, firstPage: start, endPage: selected.pageRange.end,
              pageOneMarked: page === null ? 0 : 1, editionLabel: selected.editionLabel, volumeIndex: selected.volumeIndex ?? null, partIndex: selected.partIndex ?? null }),
          }), current.id);
          library.updateCatalogue([catalogueWork]);
        } finally {
          release();
          invalidateQueries(scope, "workMetadata");
        }
      } : undefined}
      canUsePdfPage={file && ((targetPage, pdfLength) => containsReadingPage(file.pageRange, targetPage) && (pdfLength === undefined || targetPage <= pdfLength))}
      onPdfPageCount={reportPdfPageCount}
      onBuiltinFallback={reportBuiltinFallback}
      savedPage={savedPage ?? null}
      bookmarkPages={file ? personalBookmarkPages(snapshot, work.id, file) : []}
      onSaveProgressPage={item && progressEnd > 0 ? saveProgress : undefined}
      onRemoveBookmarkPage={item && file ? async page => {
        try { return library.removeReadingBookmark(work.id, file.associationId, page); }
        catch { setActivityError("Couldn’t remove bookmark."); return false; }
      } : undefined}
      onQuotesChanged={refreshQuotes} viewerUrl={viewerURL} viewerBlob={media?.blob} viewerPreviewSource={item} viewerPreviewPending={Boolean(item && !media?.error)} closeBookInfo={bookInfo ? inspector.close : undefined} bookInfoTransfer={inspector}
      emptyViewer={openingMedia ? <>
        <PdfLoadingSkeleton label={checkingLocation && !item ? "Checking folder" : "Opening PDF"} />
        {!item && <PanelButton variant="bordered" size="sm" onClick={() => window.dispatchEvent(new Event("open-reader-sources"))}>Folders</PanelButton>}
      </> : <>
        <p>{media?.error ?? missingMessage}</p>
        {media?.error && <PanelButton variant="bordered" size="sm" onClick={media.retry}>Retry</PanelButton>}
        {(!item || media?.error) && <PanelButton variant="bordered" size="sm" onClick={() => window.dispatchEvent(new Event("open-reader-sources"))}>Folders</PanelButton>}
      </>}>
      <DetailActionPanel workId={workId} shareWork={work.catalogueWorkId ? { id: work.catalogueWorkId, title: work.title, progress: savedPage && savedPage >= firstPage && savedPage <= progressEnd ? { page: savedPage - firstPage + 1, count: progressEnd - firstPage + 1 } : undefined } : undefined} deferCoverFallback coverImageUrl={cover?.source} fallbackCoverUrl={cover?.fallback} authors={publication.authors} translators={publication.translators} editors={publication.editors}
        authorAvatars={work.authorAvatars} authorBios={work.authorBios} authorQuotes={work.authorQuotes}
        tags={work.tags} introduction={publication.introduction}
        progressContent={<ProgressBar key={JSON.stringify([key, file?.pageRange.start, progressEnd])} endPage={progressEnd} firstPage={file?.pageRange.start}
          currentPage={savedPage && savedPage <= progressEnd ? savedPage : 0} onSavePage={item && progressEnd > 0 ? saveProgress : undefined} />}
        fileControls={fileControls}
        onSearch={(query) => window.dispatchEvent(new CustomEvent("open-search-drawer", { detail: { query } }))}
        isOpen={bookInfo} transfer={inspector.transfer} onToggle={inspector.toggle}
        {...activity} error={activityError}
        onToggleAction={(action) => updateActivity({ [action]: !activity?.[action] })}
        onRatingChange={(rating) => updateActivity({ rating })}
        onEdit={inspector.showEditor}
        editorContent={choosingFiles ? <ReaderFiles workTitle={work.title} files={[...hostedFiles.flatMap(entry => {
          return work.catalogueWorkId ? [{ id: entry.id, association: { kind: "hosted" as const, workId: work.catalogueWorkId, associationId: entry.id }, name: entry.filename, ...readerFileBibliography(work, entry, entry.filename), coverUrl: entry.cover_url ?? undefined, fallbackCoverUrl: work.coverUrl, startPage: entry.page_start, preview: work.hostedFileUrls?.[entry.filename], unavailable: !work.hostedFileUrls?.[entry.filename] }] : [];
        }), ...options.map((entry) => {
          const preview = snapshot.items.find((item) => item.sourceId === entry.sourceId && item.path === entry.path);
          const filename = entry.path.split("/").at(-1) ?? entry.path;
          return { id: entry.associationId, association: { kind: "library" as const, membershipId: work.id, associationId: entry.associationId }, name: filename, ...readerFileBibliography(work, entry, filename), coverUrl: entry.coverUrl, fallbackCoverUrl: work.coverUrl, startPage: entry.pageRange.start, unavailable: !preview, preview };
        })]} active={bookInfo} library={library}
          showFileCovers selected={file && { kind: "library", membershipId: work.id, associationId: file.associationId }} onBack={inspector.backFromFiles} onSelect={(identity) => {
            if (identity.kind === "hosted" && identity.workId === work.catalogueWorkId) openHosted(identity.associationId);
            else if (identity.kind === "library" && identity.membershipId === work.id) {
              const next = options.find(({ associationId }) => associationId === identity.associationId);
              if (next && next.associationId !== file?.associationId) selectFile(next);
            }
          }} /> : editing && file ? <LibraryWorkPicker key={`${work.id}:${file.associationId}`} source={work} file={file} active={bookInfo} openAssociated onBack={inspector.backFromEditor} onOpenReader={inspector.backFromEditor} /> : editing && work.catalogueWorkId ? <CanonicalEditor key={work.catalogueWorkId} id={work.catalogueWorkId} active={bookInfo} onBack={inspector.backFromEditor} /> : editing ? <PersonalBookInfo key={work.id} work={work} active={bookInfo}
          file={file} pdf={pdf}
          onBack={inspector.backFromEditor} onSaved={inspector.backFromEditor} /> : undefined}
      />
    </ReaderWorkspace>
  );
}

// Retained, unavailable associations still need a fresh canonical editor, with a
// way back even if the Work request fails. Never reconstruct a private editor.
function CanonicalEditor({ id, active, onBack }: { id: string; active: boolean; onBack: () => void }) {
  const [work, setWork] = useState<Work>();
  const [error, setError] = useState<{ id: string; attempt: number; message: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetchWorkById(id, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result) setWork(result); else setError({ id, attempt, message: "Work not found." });
    }).catch(cause => { if (!controller.signal.aborted) setError({ id, attempt, message: cause instanceof Error ? cause.message : "Couldn’t load Work Info." }); });
    return () => controller.abort();
  }, [id, attempt]);
  if (work?.id === id) return <WorkInfoEditor key={work.id} work={work} active={active} onBack={onBack} onSaved={onBack} />;
  const activeError = error?.id === id && error.attempt === attempt ? error.message : "";
  return <PanelSurface><PanelHeader title="Work Info" leading={<PanelNavButton direction="back" aria-label="Back" onClick={onBack} />} /><PanelBody>{activeError ? <p role="alert">{activeError} <PanelButton variant="text" onClick={() => setAttempt(value => value + 1)}>Retry</PanelButton></p> : <PanelTableSkeleton label="Loading Work Info" trailing />}</PanelBody></PanelSurface>;
}
