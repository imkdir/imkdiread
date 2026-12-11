import { PdfLoadingSkeleton, type PdfViewerProps } from "../../ui/pdf";
import { Component, lazy, Suspense, useEffect, type ReactNode } from "react";
import type { PdfSource } from "../../services/pdfDocumentStore";

export const PDFJS_TOOLBAR_HEIGHT = 40;

const loadPdfJsViewer = () => import("./PdfJsViewer");
const LazyPdfJsViewer = lazy(loadPdfJsViewer);
// eslint-disable-next-line react-refresh/only-export-components
export function preloadPdfJsViewer() {
  void loadPdfJsViewer().catch(() => { /* Normal reader fallback owns failures. */ });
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
          <PdfLoadingSkeleton label="Loading PDF viewer" toolbar />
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
