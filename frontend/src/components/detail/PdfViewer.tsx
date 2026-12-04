import { lazy, Suspense, useEffect } from "react";
import type { PdfViewerEngine } from "../../services/personalLibrary";

export const PDFJS_TOOLBAR_HEIGHT = 40;

export interface CapturedQuote {
  quote: string;
  pageNumber: number | null;
}

export interface PdfBandCapture {
  captureViewportBand: (bandTop: number, bandBottom: number) => Promise<CapturedQuote | null>;
}

export interface PdfViewerProps {
  engine: PdfViewerEngine;
  viewerUrl: string;
  blob?: Blob;
  onCaptureQuote?: (captured: CapturedQuote) => void;
  onSaveQuote?: (captured: CapturedQuote) => Promise<void> | void;
  onRegisterBandCapture?: (handle: PdfBandCapture | null) => void;
  onFallbackToBuiltin?: () => void;
}

const LazyPdfJsViewer = lazy(() => import("./PdfJsViewer"));

export function PdfViewer({
  engine,
  viewerUrl,
  blob,
  onCaptureQuote,
  onSaveQuote,
  onRegisterBandCapture,
  onFallbackToBuiltin,
}: PdfViewerProps) {
  useEffect(() => {
    if (engine === "builtin") {
      onRegisterBandCapture?.(null);
    }
  }, [engine, onRegisterBandCapture]);

  if (engine === "builtin") {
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

  return (
    <Suspense
      fallback={
        <div className="detail-pdf-placeholder">
          <p>Loading PDF viewer…</p>
        </div>
      }
    >
      <LazyPdfJsViewer
        viewerUrl={viewerUrl}
        blob={blob}
        onCaptureQuote={onCaptureQuote}
        onSaveQuote={onSaveQuote}
        onRegisterBandCapture={onRegisterBandCapture}
        onFallbackToBuiltin={onFallbackToBuiltin}
      />
    </Suspense>
  );
}
