import { useMemo } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import type { Work } from "../types";

import { useAuth } from "../components/AuthContext";
import { PanelSelectionMark } from "../ui/panel";
import { ProgressBar } from "../components/ProgressBar";
import { DropboxFileIcon, FinderButton } from "../components/FinderButton";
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
}

export function DetailPageWrapper() {
  const { user } = useAuth();
  const { id, quoteId } = useParams<{ id: string; quoteId?: string }>();
  const location = useLocation();
  const hintedWork = location.state?.work as Work | undefined;
  const initialWork = useMemo(() => {
    if (!hintedWork || hintedWork.id !== id || hintedWork.personal) return undefined;
    return { ...hintedWork, quotes: undefined, current_page: undefined,
      read: undefined, liked: undefined, shelved: undefined, rating: undefined };
  }, [hintedWork, id]);
  if (id && isPersonalWorkId(id)) {
    return user ? <PersonalWorkView id={id.slice(personalWorkPrefix.length)} key={user.id + ":" + id} /> :
      <Navigate to="/" state={{ from: location }} replace />;
  }
  const parsedQuoteId = quoteId ? Number.parseInt(quoteId, 10) : null;
  const initialConversationQuoteId =
    parsedQuoteId && Number.isInteger(parsedQuoteId) && parsedQuoteId > 0
      ? parsedQuoteId
      : null;

  return (
    <DetailPage
      key={(user?.id ?? "guest") + ":" + id}
      workId={id || ""}
      initialWork={initialWork}
      initialConversationQuoteId={initialConversationQuoteId}
    />
  );
}

function DetailPage({
  workId,
  initialWork,
  initialConversationQuoteId = null,
}: Props) {
  const detail = useDetailPage({ workId, initialWork });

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
    selectedPdfUrl,
    dropboxUrl,
    isFinderDropdownOpen,
    finderFiles,
    isActionDrawerOpen,
    displayRating,
    displayQuotes,
    fetchData,
    toggleActionDrawer,
    closeActionDrawer,
    toggleAction,
    handleStarMouseMove,
    handleStarClick,
    setHoverRating,
    saveProgressPage,
    toggleFinderFiles,
    selectPdf,
  } = detail;
  if (loading) return null;

  if (!work) {
    if (loadError) return <main className="detail-reader-error"><p role="alert">{loadError}</p><button type="button" onClick={() => void fetchData()}>Retry</button></main>;
    return <Navigate to="/" replace />;
  }

  const sourceCount = finderFiles.length + (dropboxUrl ? 1 : 0);
  const localSelected = finderFiles.some(({ url }) => url === selectedPdfUrl);
  const dropboxSelected = Boolean(dropboxUrl && selectedPdfUrl === dropboxUrl);
  const fileControls = (sourceCount > 1 || dropboxUrl) && (
    <section className="detail-action-files" aria-label="PDF sources">
      <div className="detail-action-files__sources">
        {finderFiles.length > 1 ? (
          <FinderButton
            onClick={toggleFinderFiles}
            aria-label="Finder"
            title="Choose a local PDF"
            aria-expanded={isFinderDropdownOpen}
            aria-controls="detail-local-pdf-files"
          />
        ) : finderFiles.length === 1 && dropboxUrl ? (
          <FinderButton
            aria-label="Local PDF"
            title="Local PDF"
            aria-pressed={localSelected}
            onClick={() => selectPdf(finderFiles[0].url)}
          >
            {localSelected && <PanelSelectionMark className="detail-action-files__selected" />}
          </FinderButton>
        ) : null}
        {dropboxUrl && (
          <button
            type="button"
            aria-label="Dropbox"
            title="Dropbox"
            aria-pressed={dropboxSelected}
            onClick={() => selectPdf(dropboxUrl)}
          >
            <DropboxFileIcon />
            {dropboxSelected && finderFiles.length > 0 && <PanelSelectionMark className="detail-action-files__selected" />}
          </button>
        )}
      </div>
      {finderFiles.length > 1 && isFinderDropdownOpen && (
        <ul id="detail-local-pdf-files" className="detail-action-files__list">
          {finderFiles.map(({ label, url }) => (
            <li key={url}>
              <button type="button" aria-current={selectedPdfUrl === url || undefined} onClick={() => selectPdf(url)}>
                <span>{label}</span>
                {selectedPdfUrl === url && <PanelSelectionMark />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <ReaderWorkspace workId={work.id} title={work.title || "Untitled Work"} quotes={displayQuotes}
      initialQuoteId={initialConversationQuoteId} onQuotesChanged={fetchData}
      viewerUrl={viewerInitialUrl} backgroundUrl={work.background_img_url}
      emptyViewer={<p>No PDF available.</p>} closeBookInfo={isActionDrawerOpen ? closeActionDrawer : undefined}>
      <DetailActionPanel
        coverImageUrl={work.cover_img_url}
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
        displayRating={displayRating}
        isOpen={isActionDrawerOpen}
        onToggle={toggleActionDrawer}
        progressContent={work.page_count > 0 ? (
          <ProgressBar
            work={work}
            isSaving={isSavingProgress}
            onSavePage={saveProgressPage}
          />
        ) : null}
        error={actionError || loadError}
        fileControls={fileControls}
        onToggleAction={toggleAction}
        onResetHoverRating={() => setHoverRating(0)}
        onStarMouseMove={handleStarMouseMove}
        onStarClick={handleStarClick}
      />
    </ReaderWorkspace>
  );
}
