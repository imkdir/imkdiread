import { PdfLoadingSkeleton, MIN_DOUBLE_PAGE_SIDEBAR_WIDTH, MAX_DOUBLE_PAGE_SIDEBAR_WIDTH, READER_SIDEBAR_WIDTH_KEY, type PdfSidebarSlot, type PdfViewerProps } from "../../ui/pdf";
import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { PdfSource } from "../../services/pdfDocumentStore";
import { READER_SIDEBAR_HEADER_HEIGHT } from "../../ui/panel/sidebarSlot";

export const PDFJS_TOOLBAR_HEIGHT = READER_SIDEBAR_HEADER_HEIGHT;

const loadPdfJsViewer = () => import("./PdfJsViewer");
const LazyPdfJsViewer = lazy(loadPdfJsViewer);
// eslint-disable-next-line react-refresh/only-export-components
export function preloadPdfJsViewer() {
  void loadPdfJsViewer().catch(() => { /* Normal reader fallback owns failures. */ });
}

// Keep the sidebar usable while the file URL or lazy renderer is pending.
// The provider moves the same portal targets into the real viewer on commit.
export function PendingPdfChrome({ sidebarSlot, children }: { sidebarSlot: PdfSidebarSlot; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLElement>(null);
  const { onMountSlots, onCloseAnimationEnd, activeKind, closingKind } = sidebarSlot;
  useLayoutEffect(() => {
    const root = rootRef.current, headerEl = headerRef.current, bodyEl = bodyRef.current;
    if (!root || !headerEl || !bodyEl) return;
    try {
      const raw = window.localStorage.getItem(READER_SIDEBAR_WIDTH_KEY);
      const width = raw === null ? NaN : Number(raw);
      if (Number.isFinite(width) && width >= MIN_DOUBLE_PAGE_SIDEBAR_WIDTH && width <= MAX_DOUBLE_PAGE_SIDEBAR_WIDTH) {
        root.style.setProperty("--pdf-sidebar-user-width", `${Math.round(width)}px`);
      }
    } catch { /* Storage access is optional. */ }
    return onMountSlots({ headerEl, bodyEl });
  }, [onMountSlots]);
  useLayoutEffect(() => {
    // No page geometry to animate in the loading shell.
    if (!activeKind && closingKind) onCloseAnimationEnd();
  }, [activeKind, closingKind, onCloseAnimationEnd]);
  return <div ref={rootRef} className="pdfjs-viewer plato-pending-reader-chrome" data-sidebar-state={activeKind ? "open" : "closed"}>
    <div className="plato-pending-reader-chrome__document">{children}</div>
    <div className="plato-pending-reader-chrome__sidebar">
      <div ref={headerRef} className="pdfjs-viewer__sidebar-header" />
      <aside ref={bodyRef} className="pdfjs-viewer__sidebar-body" />
    </div>
  </div>;
}

function BuiltinPdfFrame({ viewerUrl }: { viewerUrl: string }) {
  return (
    <iframe
      title="PDF viewer"
      src={viewerUrl}
      width="100%"
      height="100%"
      className="detail-pdf-iframe"
    />
  );
}

class PdfJsErrorBoundary extends Component<
  { fallback: ReactNode; onError?: () => void; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onError?.();
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

export function PdfViewer({
  engine,
  layout = "continuous", loupeEnabled,
  pageOne, onSetPageOne,
  viewerUrl,
  blob,
  savedQuoteAnchors,
  savedHighlightAnchors,
  highlightColor,
  bookmarkPages,
  pageBookmark,
  onCaptureQuote,
  onSavedQuoteAction,
  onSaveQuote,
  onHighlight,
  onUpdateHighlight,
  onDeleteHighlight,
  onLookupWord,
  onPageChange,
  rightPanelEdge, panelRelease,
  sidebarSlot, renderBookLeaves, readerPreferencesOpen, onToggleReaderPreferences,
  documentSource,
  documentRevision,
  onRegisterBandCapture,
  onFallbackToBuiltin,
}: PdfViewerProps<PdfSource>) {
  useEffect(() => {
    if (engine === "builtin") {
      onRegisterBandCapture?.(null);
    }
  }, [engine, onRegisterBandCapture]);

  if (engine === "builtin") {
    return <BuiltinPdfFrame viewerUrl={viewerUrl} />;
  }

  return (
    <PdfJsErrorBoundary
      key={viewerUrl}
      fallback={<BuiltinPdfFrame viewerUrl={viewerUrl} />}
      onError={onFallbackToBuiltin}
    >
      <Suspense
        fallback={
          sidebarSlot ? <PendingPdfChrome sidebarSlot={sidebarSlot}><PdfLoadingSkeleton label="Loading PDF viewer" toolbar /></PendingPdfChrome> : <PdfLoadingSkeleton label="Loading PDF viewer" toolbar />
        }
      >
        <LazyPdfJsViewer
          layout={layout} loupeEnabled={loupeEnabled}
          pageOne={pageOne} onSetPageOne={onSetPageOne}
          viewerUrl={viewerUrl}
          blob={blob}
          savedQuoteAnchors={savedQuoteAnchors}
          savedHighlightAnchors={savedHighlightAnchors}
          highlightColor={highlightColor}
          bookmarkPages={bookmarkPages}
          pageBookmark={pageBookmark}
          onCaptureQuote={onCaptureQuote}
          onSavedQuoteAction={onSavedQuoteAction}
          onSaveQuote={onSaveQuote}
          onHighlight={onHighlight}
          onUpdateHighlight={onUpdateHighlight}
          onDeleteHighlight={onDeleteHighlight}
          onLookupWord={onLookupWord}
          onPageChange={onPageChange}
          rightPanelEdge={rightPanelEdge}
          panelRelease={panelRelease}
          sidebarSlot={sidebarSlot}
          readerPreferencesOpen={readerPreferencesOpen}
          onToggleReaderPreferences={onToggleReaderPreferences}
          renderBookLeaves={renderBookLeaves}
          documentSource={documentSource}
          documentRevision={documentRevision}
          onRegisterBandCapture={onRegisterBandCapture}
          onFallbackToBuiltin={onFallbackToBuiltin}
        />
      </Suspense>
    </PdfJsErrorBoundary>
  );
}
