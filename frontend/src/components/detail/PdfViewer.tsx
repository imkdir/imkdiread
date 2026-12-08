import { PdfLoadingSkeleton } from "./PdfLoadingSkeleton";
import { Component, lazy, Suspense, useEffect, type ReactNode } from "react";
import type { PdfSource } from "../../services/pdfDocumentStore";
import type { SavedQuoteAnchor } from "./savedQuoteUnderlines";
import type { PdfViewerEngine } from "../../services/personalLibrary";

export const PDFJS_TOOLBAR_HEIGHT = 40;

export interface CapturedQuote {
  quote: string;
  pageNumber: number | null;
  quoteId?: number;
}

export interface PdfBandCapture {
  captureViewportBand: (bandTop: number, bandBottom: number) => Promise<CapturedQuote | null>;
  goToPage: (pageNumber: number) => void;
}

export type SavedQuoteAction = "ask" | "share" | "delete";

export interface PdfViewerProps {
  engine: PdfViewerEngine;
  viewerUrl: string;
  blob?: Blob;
  savedQuoteAnchors?: readonly SavedQuoteAnchor[];
  bookmarkPages?: readonly number[];
  onCaptureQuote?: (captured: CapturedQuote) => boolean | void | Promise<boolean | void>;
  onSavedQuoteAction?: (action: SavedQuoteAction, quoteId: number) => Promise<boolean | void>;
  onSaveQuote?: (captured: CapturedQuote) => Promise<void> | void;
  onLookupWord?: (text: string) => void;
  onPageChange?: (page: number, pageCount: number) => void;
  documentSource?: PdfSource;
  documentRevision?: string;
  onRegisterBandCapture?: (handle: PdfBandCapture | null) => void;
  onFallbackToBuiltin?: () => void;
}

const loadPdfJsViewer = () => import("./PdfJsViewer");
const LazyPdfJsViewer = lazy(loadPdfJsViewer);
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
  viewerUrl,
  blob,
  savedQuoteAnchors,
  bookmarkPages,
  onCaptureQuote,
  onSavedQuoteAction,
  onSaveQuote,
  onLookupWord,
  onPageChange,
  documentSource,
  documentRevision,
  onRegisterBandCapture,
  onFallbackToBuiltin,
}: PdfViewerProps) {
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
          viewerUrl={viewerUrl}
          blob={blob}
          savedQuoteAnchors={savedQuoteAnchors}
          bookmarkPages={bookmarkPages}
          onCaptureQuote={onCaptureQuote}
          onSavedQuoteAction={onSavedQuoteAction}
          onSaveQuote={onSaveQuote}
          onLookupWord={onLookupWord}
          onPageChange={onPageChange}
          documentSource={documentSource}
          documentRevision={documentRevision}
          onRegisterBandCapture={onRegisterBandCapture}
          onFallbackToBuiltin={onFallbackToBuiltin}
        />
      </Suspense>
    </PdfJsErrorBoundary>
  );
}
