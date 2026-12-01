import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate, useOutletContext, useParams } from "react-router-dom";
import type { Work } from "../types";

import { AppIcon } from "../components/AppIcon";
import { ProgressBar } from "../components/ProgressBar";
import { FinderButton } from "../components/FinderButton";
import { QuoteConversationWorkspace } from "../components/QuoteConversationWorkspace";
import { ReaderSlidePanel } from "../components/ReaderEdgeBookmarks";
import { DetailActionPanel } from "../components/detail/DetailActionPanel";
import { FocusGuide } from "../components/detail/FocusGuide";
import { useDetailPage } from "../hooks/useDetailPage";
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
  const { id, quoteId } = useParams<{ id: string; quoteId?: string }>();
  const location = useLocation();
  const initialWork = location.state?.work as Work | undefined;
  const parsedQuoteId = quoteId ? Number.parseInt(quoteId, 10) : null;
  const initialConversationQuoteId =
    parsedQuoteId && Number.isInteger(parsedQuoteId) && parsedQuoteId > 0
      ? parsedQuoteId
      : null;

  return (
    <DetailPage
      key={id}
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
  const workTitleSlot = useOutletContext<HTMLElement | null>();
  const detail = useDetailPage({ workId, initialWork });
  const [narrowReader, setNarrowReader] = useState(false);
  const isDraftConversationRequested = detail.isAddQuoteModalOpen;
  const draftConversationQuote = detail.addQuoteWithTool.quote;

  const conversationPanelRef = useRef<HTMLElement | null>(null);
  const conversationMeasureRef = useRef<HTMLSpanElement | null>(null);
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
  const hasPdf = Boolean(viewerInitialUrl);
  const readerReady = !loading && Boolean(work);

  useLayoutEffect(() => {
    const measurement = conversationMeasureRef.current;
    const split = measurement?.parentElement;
    if (!readerReady || !measurement || !split) return;

    const updatePlacement = () => {
      const { width, top, height } = split.getBoundingClientRect();
      split.style.setProperty("--detail-reader-width", width + "px");
      split.style.setProperty("--detail-reader-top", top + "px");
      split.style.setProperty("--detail-reader-height", height + "px");
      setNarrowReader(measurement.getBoundingClientRect().width < MIN_CONVERSATION_WIDTH);
    };

    updatePlacement();
    const observer = new ResizeObserver(updatePlacement);
    observer.observe(measurement);
    observer.observe(split);
    return () => observer.disconnect();
  }, [readerReady]);

  const isMainVisible = !narrowReader && conversationPlacement === "inline";
  const isConversationBookmarkOpen = conversationPlacement === "bookmark";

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
          <button
            type="button"
            aria-pressed={selectedPdfUrl === finderFiles[0].url}
            onClick={() => selectPdf(finderFiles[0].url)}
          >
            <AppIcon name="pdf" size={16} /> Local PDF
          </button>
        ) : null}
        {dropboxUrl && (
          <button
            type="button"
            aria-pressed={selectedPdfUrl === dropboxUrl}
            onClick={() => selectPdf(dropboxUrl)}
          >
            <AppIcon name="dropbox" size={18} /> Dropbox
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
      {workTitleSlot && createPortal(
        <h1 className="detail-title" title={work.title}>{work.title || "Untitled Work"}</h1>,
        workTitleSlot,
      )}
      <div className="detail-split-view-container detail-split-view-container--reading">
        <span className="detail-conversation-measure" ref={conversationMeasureRef} aria-hidden="true" />
        <div className={`detail-main-content-pane${isMainVisible ? "" : " detail-main-content-pane--viewer-only"}`}>
          <ReaderSlidePanel
            kind="conversation"
            mode={isMainVisible ? "inline" : isConversationBookmarkOpen ? "open" : "closed"}
            onToggle={toggleConversationBookmark}
            onClose={() => setConversationPlacement("collapsed")}
            panelRef={conversationPanelRef}
          >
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
          </ReaderSlidePanel>
        </div>
        <div className="detail-pdf-viewer-pane">
          {viewerInitialUrl ? (
            <div className="detail-pdf-frame-wrapper">
              <iframe
                title="PDF viewer"
                src={viewerInitialUrl}
                width="100%"
                height="100%"
                className="detail-pdf-iframe"
              />
              <FocusGuide />
            </div>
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
