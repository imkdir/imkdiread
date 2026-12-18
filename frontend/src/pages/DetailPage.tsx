import { itemKey } from "../domain/fileAssociations";
import { readerIdentity } from "../../../shared/readerIdentity.mjs";
import { hostedReadingRange, containsReadingPage } from "../../../shared/readingRange.mjs";
import { publicationCoverSources, publicationPresentation, quotePublicationLabel, readerFileBibliography } from "../utils/filePresentation";
import { PdfLoadingSkeleton } from "../ui/pdf";
import { useMemo, useState } from "react";
import { Navigate, useLocation, useParams, useNavigate } from "react-router-dom";
import type { Quote, Work } from "../types";
import { useAuth } from "../components/AuthContext";
import { ProgressBar } from "../ui/publication";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { personalBookLink } from "../services/personalLibrary";
import { FinderIcon } from "../components/FinderButton";
import { PanelButton } from "../ui/panel";
import { ReaderFiles } from "../components/detail/ReaderFiles";
import type { ReaderFileChoice } from "../components/detail/readerFileSections";
import { WorkInfoEditor } from "../components/detail/WorkInfoEditor";
import { DetailActionPanel } from "../components/detail/DetailActionPanel";
import { ReaderWorkspace } from "../components/detail/ReaderWorkspace";
import { useWorkInfoNavigation } from "../hooks/useWorkInfoNavigation";
import { useDetailPage } from "../hooks/useDetailPage";
import { PersonalWorkView } from "./PersonalWorkView";
import "./DetailPage.css";

interface Props {
  workId: string;
  initialWork?: Work;
  initialConversationQuoteId?: number | null;
  initialQuote?: Quote | null;
  initialPage?: number | null;
  initialAssociationId?: string | null;
}

export function DetailPageWrapper({
  workId,
  initialQuoteId,
  initialQuote = null,
  initialPage = null,
}: {
  workId?: string;
  initialQuoteId?: number | null;
  initialQuote?: Quote | null;
  initialPage?: number | null;
} = {}) {
  const { user } = useAuth();
  const params = useParams<{ id: string; quoteId?: string }>();
  const id = workId ?? params.id;
  const quoteId = params.quoteId;
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const selectedAssociation = query.get("association");
  const requestedPage = query.has("page") ? Number(query.get("page")) : null;
  const hintedWork = location.state?.work as Work | undefined;
  const initialWork = useMemo(() => {
    if (workId || !hintedWork || hintedWork.id !== id || hintedWork.personal) return undefined;
    return { ...hintedWork, quotes: undefined, current_page: undefined, progress_saved_at: undefined, file_progress: undefined, progress_association_id: undefined, progress_page_range: undefined,
      read: undefined, liked: undefined, shelved: undefined, rating: undefined };
  }, [hintedWork, id, workId]);
  const parsedQuoteId = quoteId ? Number.parseInt(quoteId, 10) : null;
  const resolvedQuoteId =
    initialQuoteId !== undefined
      ? initialQuoteId
      : parsedQuoteId && Number.isInteger(parsedQuoteId) && parsedQuoteId > 0
        ? parsedQuoteId
        : null;
  const identity = id ? readerIdentity(id) : undefined;
  if (identity?.kind === "membership") {
    return user ? (
      <PersonalWorkView
        id={identity.membershipId}
        initialQuoteId={resolvedQuoteId}
        initialQuote={initialQuote}
        initialPage={initialPage}
        key={`${user.id}:${id}:${resolvedQuoteId ?? ""}`}
      />
    ) : (
      <Navigate to="/" state={{ from: location }} replace />
    );
  }

  return (
    <DetailPage
      key={`${user?.id ?? "guest"}:${id}:${resolvedQuoteId ?? ""}:${selectedAssociation ?? ""}:${requestedPage ?? ""}`}
      workId={id || ""}
      initialWork={initialWork}
      initialConversationQuoteId={resolvedQuoteId}
      initialQuote={initialQuote}
      initialPage={initialPage ?? requestedPage}
      initialAssociationId={selectedAssociation}
    />
  );
}

function DetailPage({
  workId,
  initialWork,
  initialConversationQuoteId = null,
  initialQuote = null,
  initialPage = null,
  initialAssociationId = null,
}: Props) {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { library, snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const linked = user ? snapshot.catalogue.find(entry => entry.catalogueWorkId === workId) : undefined;
  const inspector = useWorkInfoNavigation();
  const choosingFile = inspector.page === "files";
  const editing = inspector.page === "editor";
  const [coverRevision, setCoverRevision] = useState(0);
  const detail = useDetailPage({ workId, initialWork, initialPage, initialSourcePdf: initialQuote?.source_pdf, initialAssociationId: initialQuote?.source_association_id ?? initialAssociationId, probePdfForProgress: inspector.isOpen && !choosingFile && !editing });

  const openSearchDrawer = (query: string) => {
    window.dispatchEvent(
      new CustomEvent("open-search-drawer", {
        detail: { query },
      }),
    );
  };

  const {
    work,
    loading,
    loadError,
    actionError,
    read,
    liked,
    shelved,
    isSavingProgress,
    viewerInitialUrl,
    viewerPending,
    selectedFile, savedPage, firstPage, progressEnd, reportPdfPageCount, canUsePdfPage,
    finderFiles,
    rating,
    displayQuotes,
    fetchData,
    toggleAction,
    setWorkRating,
    saveProgressPage,
    removeBookmarkPage,
    selectPdf, setPageOne,
  } = detail;
  if (loading) return <div className="detail-page detail-page--reader"><PdfLoadingSkeleton label="Loading book" /></div>;

  if (!work) {
    if (loadError) return <main className="detail-reader-error"><p role="alert">{loadError}</p><PanelButton variant="bordered" size="sm" onClick={() => void fetchData()}>Retry</PanelButton></main>;
    return <Navigate to="/" replace />;
  }

  const selectedFilename = selectedFile?.filename;
  const workCoverUrl = work.cover_img_url && coverRevision > 0
    ? `${work.cover_img_url}?v=${coverRevision}` : work.cover_img_url;
  const personalFiles = linked?.files ?? [];
  const readerFiles: ReaderFileChoice[] = choosingFile ? (work.file_associations ?? []).map<ReaderFileChoice>(file => {
    const preview = work.files?.[file.filename];
    return { id: file.id, association: { kind: "hosted", workId: work.id, associationId: file.id }, name: file.filename, ...readerFileBibliography(work, file, file.filename),
      coverUrl: file.cover_url ?? undefined, fallbackCoverUrl: workCoverUrl ?? undefined, startPage: file.page_start, preview, previewRevision: work.file_document_versions?.[file.filename] ?? work.file_versions?.[file.filename] ?? undefined, unavailable: !preview };
  }) : [];
  if (choosingFile && linked) for (const entry of personalFiles) {
    const preview = snapshot.items.find(item => item.media === "pdf" && itemKey(item.sourceId, item.path) === itemKey(entry.sourceId, entry.path));
    const filename = entry.path.split("/").at(-1) ?? entry.path;
    readerFiles.push({ id: entry.associationId, association: { kind: "library", membershipId: linked.id, associationId: entry.associationId }, name: filename, ...readerFileBibliography(work, entry, filename),
      coverUrl: entry.coverUrl, fallbackCoverUrl: workCoverUrl ?? undefined, startPage: entry.pageRange.start, preview, unavailable: !preview });
  }
  function openPrivate(associationId: string, page?: number) {
    const file = linked?.files.find(entry => entry.associationId === associationId);
    if (!linked || !file || (page !== undefined && !containsReadingPage(file.pageRange, page)) || !snapshot.items.some(item => item.media === "pdf" && item.sourceId === file.sourceId && item.path === file.path)) return false;
    navigate(personalBookLink(linked.id, file) + (page === undefined ? "" : `&page=${page}`));
    return true;
  }
  const fileControls = ((work.file_associations?.length ?? 0) > 0 || personalFiles.length > 0) && <PanelButton variant="icon" aria-label="Files" title="Files" onClick={inspector.showFiles}><FinderIcon /></PanelButton>;

  const cover = publicationCoverSources(selectedFile?.cover_url, workCoverUrl);

  const publication = publicationPresentation(work, selectedFile);

  return (
    <ReaderWorkspace workId={work.id} title={publication.title} subtitle={publication.subtitle} artworkUrl={work.artwork_url ?? null} quotes={displayQuotes}
      bookLeafContent={{ title: publication.title, authors: publication.authors, translators: publication.translators, editors: publication.editors, tags: work.tags, onSearch: openSearchDrawer, introduction: publication.introduction, cover: cover.source, fallbackCover: cover.fallback }}
      quotePublication={(quote) => quotePublicationLabel(work, quote, work.file_associations ?? [], personalFiles)}
      initialQuoteId={initialConversationQuoteId} initialQuote={initialQuote} onQuotesChanged={fetchData}
      hostedQuoteSources={Object.fromEntries(Object.entries(work.files ?? {}).map(([filename, url]) => [filename, { url, revision: work.file_document_versions?.[filename] ?? work.file_versions?.[filename] ?? undefined }]))}
      viewerUrl={viewerInitialUrl} viewerPreviewRevision={selectedFilename ? work.file_document_versions?.[selectedFilename] ?? work.file_versions?.[selectedFilename] ?? undefined : undefined} sourcePdf={selectedFilename} viewerAssociationId={selectedFile?.id}
      pageOne={selectedFile && (selectedFile.page_one_marked ?? Number(selectedFile.page_start !== 1)) === 1 ? selectedFile.page_start : null}
      onSetPageOne={isAdmin && work.file_details && selectedFile ? setPageOne : undefined}
      canUsePdfPage={canUsePdfPage} onPdfPageCount={reportPdfPageCount}
      onSelectQuoteAssociation={(id, page) => selectPdf(id, page) || openPrivate(id, page)}
      onSelectQuotePdf={(filename, page) => {
        const editions = finderFiles.filter(file => file.filename === filename && containsReadingPage(hostedReadingRange(file), page));
        return editions.length === 1 && selectPdf(editions[0].id, page);
      }}
      savedPage={savedPage} bookmarkPages={selectedFile ? (work.file_bookmarks === undefined ? (savedPage > 0 ? [savedPage] : []) : work.file_bookmarks[selectedFile.id] ?? []) : []} isSavingProgress={isSavingProgress} onSaveProgressPage={selectedFile && progressEnd > 0 ? saveProgressPage : undefined} onRemoveBookmarkPage={removeBookmarkPage}
      emptyViewer={viewerPending ? (loadError ? <><p role="alert">{loadError}</p><PanelButton variant="bordered" size="sm" onClick={() => void fetchData()}>Retry</PanelButton></> : <PdfLoadingSkeleton label="Opening PDF" />) : <p>No PDF available.</p>} closeBookInfo={inspector.isOpen ? inspector.close : undefined} bookInfoTransfer={inspector}>
      <DetailActionPanel
        workId={work.id}
        shareWork={user ? { id: work.id, title: work.title, progress: progressEnd >= firstPage && savedPage >= firstPage ? { page: savedPage - firstPage + 1, count: progressEnd - firstPage + 1 } : undefined } : undefined}
        coverImageUrl={cover.source}
        fallbackCoverUrl={cover.fallback}
        authors={publication.authors} translators={publication.translators} editors={publication.editors}
        authorAvatars={work.author_avatars}
        authorBios={work.author_bios}
        authorQuotes={work.author_quotes}
        introduction={publication.introduction}
        tags={work.tags}
        onSearch={openSearchDrawer}
        read={read}
        liked={liked}
        shelved={shelved}
        rating={rating}
        isOpen={inspector.isOpen}
        transfer={inspector.transfer}
        onToggle={inspector.toggle}
        onEdit={user && (!isAdmin || (!viewerPending && work.file_details)) ? inspector.showEditor : undefined}
        editorContent={choosingFile ? <ReaderFiles workTitle={work.title} files={readerFiles} selected={selectedFile && { kind: "hosted", workId: work.id, associationId: selectedFile.id }} active={inspector.isOpen} library={library} showFileCovers
          onBack={inspector.backFromFiles} onSelect={(identity) => {
            if (identity.kind === "hosted" && identity.workId === work.id && identity.associationId !== selectedFile?.id) selectPdf(identity.associationId);
            else if (identity.kind === "library" && identity.membershipId === linked?.id) openPrivate(identity.associationId);
          }} /> : user && editing ? (
          <WorkInfoEditor
            key={work.id}
            work={work}
            active={inspector.isOpen}
            onBack={inspector.backFromEditor}
            onSaved={(coverUpdated) => {
              if (coverUpdated) setCoverRevision((v) => v + 1);
              // The editor’s committed Work publication already refreshes the reader.
              inspector.backFromEditor();
            }}
          />
        ) : undefined}
        progressContent={(
          <ProgressBar
            key={JSON.stringify([selectedFile?.id, firstPage, progressEnd])}
            endPage={progressEnd}
            firstPage={firstPage}
            currentPage={savedPage}
            isSaving={isSavingProgress}
            onSavePage={selectedFile && progressEnd > 0 ? saveProgressPage : undefined}
          />
        )}
        error={actionError || loadError}
        fileControls={fileControls}
        onToggleAction={toggleAction}
        onRatingChange={setWorkRating}
      />
    </ReaderWorkspace>
  );
}
