import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import type { Work } from "../types";

import { useAuth } from "../components/AuthContext";
import { AppIcon } from "../components/AppIcon";
import { ProgressBar } from "../components/ProgressBar";
import { FinderButton } from "../components/FinderButton";
import { QuoteConversationWorkspace } from "../components/QuoteConversationWorkspace";
import { ReaderSlidePanel } from "../components/ReaderEdgeBookmarks";
import { DetailActionPanel } from "../components/detail/DetailActionPanel";
import { FocusGuide } from "../components/detail/FocusGuide";
import { useDetailPage } from "../hooks/useDetailPage";
import { isPersonalWorkId, personalWorkPrefix } from "../services/personalCatalogue";
import { PersonalWorkView } from "./PersonalWorkView";
import "./DetailPage.css";

const MIN_CONVERSATION_WIDTH = 430;

interface Props {
  workId: string;
  initialWork?: Work;
  initialConversationQuoteId?: number | null;
}

interface QuoteConversationDraftIntent {
  token: number;
  quote: string;
}

export function DetailPageWrapper() {
  const { user } = useAuth();
  const { id, quoteId } = useParams<{ id: string; quoteId?: string }>();
  const location = useLocation();
  if (id && isPersonalWorkId(id)) {
    return user ? <PersonalWorkView id={id.slice(personalWorkPrefix.length)} key={user.id + ":" + id} /> :
      <Navigate to="/" state={{ from: location }} replace />;
  }
  const initialWork = location.state?.work as Work | undefined;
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
  const navigate = useNavigate();
  const { user } = useAuth();
  const detail = useDetailPage({ workId, initialWork });
  const [narrowReader, setNarrowReader] = useState(false);
  const isDraftConversationRequested = Boolean(user) && detail.isAddQuoteModalOpen;
  const draftConversationQuote = detail.addQuoteWithTool.quote;

  const conversationPanelRef = useRef<HTMLElement | null>(null);
  const conversationMeasureRef = useRef<HTMLSpanElement | null>(null);
  const pdfPaneRef = useRef<HTMLDivElement>(null);
  const [conversationDraftIntent, setConversationDraftIntent] =
    useState<QuoteConversationDraftIntent | null>(null);
  const [conversationPlacement, setConversationPlacement] = useState<
    "inline" | "collapsed" | "bookmark"
  >("inline");

  useEffect(() => {
    setConversationDraftIntent(null);
    setConversationPlacement("inline");
  }, [workId]);

  const revealConversations = useCallback(() => {
    const width = conversationMeasureRef.current?.getBoundingClientRect().width ?? Infinity;
    const useBookmark = width < MIN_CONVERSATION_WIDTH;
    setConversationPlacement((placement) =>
      !useBookmark && placement === "inline" ? "inline" : "bookmark",
    );
  }, []);

  useEffect(() => {
    if (!isDraftConversationRequested) {
      return;
    }

    setConversationDraftIntent({
      token: Date.now(),
      quote: draftConversationQuote || "",
    });
    revealConversations();
  }, [
    draftConversationQuote,
    isDraftConversationRequested,
    revealConversations,
  ]);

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
  const workTitle = work && (work.title || "Untitled Work");

  useEffect(() => {
    if (!workTitle) return;
    const previousTitle = document.title;
    document.title = workTitle;
    return () => { document.title = previousTitle; };
  }, [workTitle]);

  const hasPdf = Boolean(viewerInitialUrl);
  const readerReady = !loading && Boolean(work);

  useLayoutEffect(() => {
    const measurement = conversationMeasureRef.current;
    const split = measurement?.parentElement;
    const viewer = pdfPaneRef.current;
    if (!readerReady || !measurement || !split || !viewer) return;

    // The shell drawers and the reader drawers share the viewer's edge.
    const root = document.documentElement.style;
    const updatePlacement = () => {
      split.style.setProperty("--detail-reader-width", split.getBoundingClientRect().width + "px");
      const rect = viewer.getBoundingClientRect();
      root.setProperty("--reader-viewer-right", window.innerWidth - rect.right + "px");
      root.setProperty("--reader-viewer-top", rect.top + "px");
      root.setProperty("--reader-viewer-height", rect.height + "px");
      setNarrowReader(measurement.getBoundingClientRect().width < MIN_CONVERSATION_WIDTH);
    };

    updatePlacement();
    const observer = new ResizeObserver(updatePlacement);
    observer.observe(measurement);
    observer.observe(split);
    observer.observe(viewer);
    window.addEventListener("resize", updatePlacement);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updatePlacement);
      root.removeProperty("--reader-viewer-right");
      root.removeProperty("--reader-viewer-top");
      root.removeProperty("--reader-viewer-height");
    };
  }, [readerReady]);

  const isMainVisible = !user || (!narrowReader && conversationPlacement === "inline");
  const isConversationBookmarkOpen = Boolean(user) && conversationPlacement === "bookmark";

  const collapseConversations = useCallback(() => {
    setConversationPlacement("collapsed");
    window.requestAnimationFrame(() => {
      document.getElementById("reader-conversation-bookmark")?.focus({ preventScroll: true });
    });
  }, []);

  const toggleConversationBookmark = () => {
    if (isConversationBookmarkOpen) {
      collapseConversations();
      return;
    }
    setConversationPlacement("bookmark");
  };

  const dockConversations = () => {
    setConversationPlacement("inline");
    conversationPanelRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (isConversationBookmarkOpen) {
      conversationPanelRef.current?.focus({ preventScroll: true });
    }
  }, [isConversationBookmarkOpen]);

  useEffect(() => {
    const handleAppEscape = (event: Event) => {
      if (isActionDrawerOpen) {
        closeActionDrawer();
        event.preventDefault();
        return;
      }

      if (isConversationBookmarkOpen) {
        collapseConversations();
        event.preventDefault();
        return;
      }

      if (hasPdf) {
        event.preventDefault();
      }
    };

    window.addEventListener("app-escape", handleAppEscape);
    return () => window.removeEventListener("app-escape", handleAppEscape);
  }, [closeActionDrawer, collapseConversations, isActionDrawerOpen, isConversationBookmarkOpen, hasPdf]);

  if (loading) return null;

  if (!work) {
    return (
      <div className="detail-page">
        <div className="detail-split-view-container detail-split-view-container--centered">
          <div className="detail-main-content-pane">
            <section className="detail-missing-work">
              <p className="detail-label">Missing work</p>
              <h1 className="detail-title detail-missing-work__title">Work not found</h1>
              <button
                type="button"
                className="detail-btn"
                onClick={() => navigate(-1)}
              >
                Back
              </button>
            </section>
          </div>
        </div>
      </div>
    );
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
          >
            {localSelected && <SelectedSourceMark />}
          </FinderButton>
        ) : finderFiles.length === 1 && dropboxUrl ? (
          <FinderButton
            aria-label="Local PDF"
            title="Local PDF"
            aria-pressed={localSelected}
            onClick={() => selectPdf(finderFiles[0].url)}
          >
            {localSelected && <SelectedSourceMark />}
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
            <AppIcon name="dropbox" className="detail-action-files__dropbox-icon" size={28} />
            {dropboxSelected && <SelectedSourceMark />}
          </button>
        )}
      </div>
      {finderFiles.length > 1 && isFinderDropdownOpen && (
        <ul id="detail-local-pdf-files" className="detail-action-files__list">
          {finderFiles.map(({ label, url }) => (
            <li key={label}>
              <button type="button" aria-current={selectedPdfUrl === url || undefined} onClick={() => selectPdf(url)}>
                <span>{label}</span>
                {selectedPdfUrl === url && <AppIcon name="check" size={16} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const workspace = (
    <QuoteConversationWorkspace
      key={`detail-quote-workspace-${work.id}-${initialConversationQuoteId || "none"}-${conversationDraftIntent?.token || 0}`}
      workId={work.id}
      quotes={displayQuotes}
      initialQuoteId={initialConversationQuoteId}
      incomingDraft={conversationDraftIntent}
      onRefresh={fetchData}
      onDock={isConversationBookmarkOpen && !narrowReader ? dockConversations : undefined}
      onRevealConversation={revealConversations}
    />
  );

  return (
    <div
      className="detail-page detail-page--reader"
      style={
        {
          "--detail-min-conversation-width": MIN_CONVERSATION_WIDTH + "px",
          "--detail-page-border-image": work.background_img_url
            ? `url("${work.background_img_url}")`
            : "none",
        } as React.CSSProperties
      }
    >
      <div className={`detail-split-view-container detail-split-view-container--reading${!user && narrowReader ? " detail-split-view-container--guest-narrow" : ""}`}>
        <span className="detail-conversation-measure" ref={conversationMeasureRef} aria-hidden="true" />
        <div className={`detail-main-content-pane${isMainVisible ? "" : " detail-main-content-pane--viewer-only"}`}>
          {user ? (
            <ReaderSlidePanel
              kind="conversation"
              mode={isMainVisible ? "inline" : isConversationBookmarkOpen ? "open" : "closed"}
              onToggle={toggleConversationBookmark}
              onClose={() => setConversationPlacement("collapsed")}
              panelRef={conversationPanelRef}
            >
              {workspace}
            </ReaderSlidePanel>
          ) : workspace}
        </div>
        <div className="detail-pdf-viewer-pane" ref={pdfPaneRef}>
          {viewerInitialUrl ? (
            <FocusGuide>
              <iframe
                title="PDF viewer"
                src={viewerInitialUrl}
                width="100%"
                height="100%"
                className="detail-pdf-iframe"
              />
            </FocusGuide>
          ) : (
            <div className="detail-pdf-placeholder">
              <p>No PDF available.</p>
            </div>
          )}
        </div>
      </div>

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
        fileControls={fileControls}
        onToggleAction={toggleAction}
        onResetHoverRating={() => setHoverRating(0)}
        onStarMouseMove={handleStarMouseMove}
        onStarClick={handleStarClick}
      />
    </div>
  );
}

function SelectedSourceMark() {
  return (
    <svg
      className="detail-action-files__selected"
      viewBox="0 0 18 18"
      width="18"
      height="18"
      aria-hidden="true"
    >
      <path d="M4 9.5 7.3 13 14 5" fill="none" stroke="currentColor" strokeWidth="3pt"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
