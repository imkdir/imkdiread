import { hostedPdfFilename } from "../utils/quoteText";
import { PdfLoadingSkeleton } from "../components/detail/PdfLoadingSkeleton";
import { useMemo, useState } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import type { Quote, Work } from "../types";

import { useAuth } from "../components/AuthContext";
import { ProgressBar } from "../components/ProgressBar";
import { FinderButton } from "../components/FinderButton";
import { ReaderFiles } from "../components/detail/ReaderFiles";
import { CatalogueBookInfo } from "../components/detail/CatalogueBookInfo";
import { DetailActionPanel } from "../components/detail/DetailActionPanel";
import { ReaderWorkspace } from "../components/detail/ReaderWorkspace";
import { useDetailPage } from "../hooks/useDetailPage";
import { isPersonalWorkId, personalWorkPrefix } from "../services/personalCatalogue";
import { PersonalWorkView } from "./PersonalWorkView";
import "./DetailPage.css";

interface Props {
  workId: string;
  initialWork?: Work;
  initialConversationQuoteId?: number | null;
  initialQuote?: Quote | null;
  initialPage?: number | null;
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
  const hintedWork = location.state?.work as Work | undefined;
  const initialWork = useMemo(() => {
    if (workId || !hintedWork || hintedWork.id !== id || hintedWork.personal) return undefined;
    return { ...hintedWork, quotes: undefined, current_page: undefined, progress_saved_at: undefined,
      read: undefined, liked: undefined, shelved: undefined, rating: undefined };
  }, [hintedWork, id, workId]);
  const parsedQuoteId = quoteId ? Number.parseInt(quoteId, 10) : null;
  const resolvedQuoteId =
    initialQuoteId !== undefined
      ? initialQuoteId
      : parsedQuoteId && Number.isInteger(parsedQuoteId) && parsedQuoteId > 0
        ? parsedQuoteId
        : null;
  if (id && isPersonalWorkId(id)) {
    return user ? (
      <PersonalWorkView
        id={id.slice(personalWorkPrefix.length)}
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
      key={`${user?.id ?? "guest"}:${id}:${resolvedQuoteId ?? ""}`}
      workId={id || ""}
      initialWork={initialWork}
      initialConversationQuoteId={resolvedQuoteId}
      initialQuote={initialQuote}
      initialPage={initialPage}
    />
  );
}

function DetailPage({
  workId,
  initialWork,
  initialConversationQuoteId = null,
  initialQuote = null,
  initialPage = null,
}: Props) {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [editing, setEditing] = useState(false);
  const [choosingFile, setChoosingFile] = useState(false);
  const [coverRevision, setCoverRevision] = useState(0);
  const detail = useDetailPage({ workId, initialWork, initialPage, initialSourcePdf: initialQuote?.source_pdf });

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
    selectedPdfUrl,
    finderFiles,
    isActionDrawerOpen,
    rating,
    displayQuotes,
    fetchData,
    toggleActionDrawer,
    closeActionDrawer,
    toggleAction,
    setWorkRating,
    saveProgressPage,
    selectPdf,
  } = detail;
  if (loading) return <div className="detail-page detail-page--reader"><PdfLoadingSkeleton label="Loading book" /></div>;

  if (!work) {
    if (loadError) return <main className="detail-reader-error"><p role="alert">{loadError}</p><button type="button" onClick={() => void fetchData()}>Retry</button></main>;
    return <Navigate to="/" replace />;
  }

  const localSelected = finderFiles.some(({ url }) => url === selectedPdfUrl);
  const selectedFilename = localSelected && selectedPdfUrl ? hostedPdfFilename(selectedPdfUrl) : undefined;
  const readerFiles = choosingFile ? finderFiles.map(({ url }, index) => {
    const filename = hostedPdfFilename(url);
    const volumes = work.volumes?.filter(volume => volume.files.some(file => file.filename === filename));
    const volumeTitle = volumes?.map(volume => volume.title).join(" · ");
    const fileInfo = filename ? work.file_info?.[filename] : undefined;
    return {
      id: url,
      name: volumeTitle || fileInfo?.edition || (finderFiles.length === 1 ? work.title : `File ${index + 1}`),
      detail: volumeTitle ? fileInfo?.edition : undefined,
      coverUrl: fileInfo?.cover_url,
      startPage: fileInfo?.page_one,
      preview: url,
    };
  }) : [];
  const fileControls = finderFiles.length > 0 && <section className="detail-action-files" aria-label="PDF sources">
    <div className="detail-action-files__sources"><FinderButton aria-label="Finder files" title="Finder files" onClick={() => setChoosingFile(true)} /></div>
  </section>;

  const workCoverUrl = work.cover_img_url && coverRevision > 0
    ? `${work.cover_img_url}?v=${coverRevision}`
    : work.cover_img_url;
  const fileCoverUrl = selectedFilename ? work.file_info?.[selectedFilename]?.cover_url : undefined;

  return (
    <ReaderWorkspace workId={work.id} title={work.title || "Untitled"} quotes={displayQuotes}
      initialQuoteId={initialConversationQuoteId} initialQuote={initialQuote} onQuotesChanged={fetchData}
      viewerUrl={viewerInitialUrl} sourcePdf={selectedFilename}
      onSelectQuotePdf={(filename, page) => {
        const edition = finderFiles.find(({ url }) => hostedPdfFilename(url) === filename);
        if (!edition || edition.url === selectedPdfUrl) return false;
        selectPdf(edition.url, page);
        return true;
      }}
      backgroundUrl={work.background_img_url}
      savedPage={work.current_page} isSavingProgress={isSavingProgress} onSaveProgressPage={saveProgressPage}
      emptyViewer={viewerPending ? (loadError ? <><p role="alert">{loadError}</p><button type="button" onClick={() => void fetchData()}>Retry</button></> : <PdfLoadingSkeleton label="Opening PDF" />) : <p>No PDF available.</p>} closeBookInfo={isActionDrawerOpen ? closeActionDrawer : undefined}>
      <DetailActionPanel
        coverImageUrl={fileCoverUrl ?? workCoverUrl}
        fallbackCoverUrl={fileCoverUrl ? workCoverUrl : undefined}
        authors={work.authors}
        authorAvatars={work.author_avatars}
        authorBios={work.author_bios}
        authorQuotes={work.author_quotes}
        introduction={work.introduction}
        tags={work.tags}
        onSearch={openSearchDrawer}
        read={read}
        liked={liked}
        shelved={shelved}
        rating={rating}
        isOpen={isActionDrawerOpen}
        onToggle={toggleActionDrawer}
        onEdit={isAdmin ? () => setEditing(true) : undefined}
        editorContent={choosingFile ? <ReaderFiles files={readerFiles} selected={selectedPdfUrl} active={isActionDrawerOpen} showFileCovers
          onBack={() => setChoosingFile(false)} onSelect={(url) => {
            if (url === selectedPdfUrl) return;
            const filename = hostedPdfFilename(url);
            const filePageOne = filename ? work.file_info?.[filename]?.page_one : undefined;
            selectPdf(url, filePageOne ?? (work.current_page || work.page_one || 1));
          }} /> : isAdmin && editing ? (
          <CatalogueBookInfo
            work={work}
            active={isActionDrawerOpen}
            onBack={() => setEditing(false)}
            onFileSaved={fetchData}
            onSaved={async (coverUpdated) => {
              if (coverUpdated) setCoverRevision((v) => v + 1);
              await fetchData();
              setEditing(false);
            }}
          />
        ) : undefined}
        progressContent={(
          <ProgressBar
            pageCount={work.page_count}
            currentPage={work.current_page}
            isSaving={isSavingProgress}
            onSavePage={saveProgressPage}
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
