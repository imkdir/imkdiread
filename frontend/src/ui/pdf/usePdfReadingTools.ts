import { useLayoutEffect, useRef, type RefObject } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFViewer as PDFViewerInstance, EventBus } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import type { ReaderLayoutMode } from "./pdfViewerContract";
import type { SelectionPopup } from "./PdfSelectionOverlay";
import { installPdfLoupe } from "./pdfLoupe";
import { installPdfPageCurl } from "./pdfPageCurl";

export type PdfCurlRef = RefObject<ReturnType<typeof installPdfPageCurl> | null>;

/** Install tools on an admitted viewer. Neither tool acquires the document or controls its lifetime. */
export function usePdfReadingTools({ curlRef, stageRef, containerRef, pdfViewerRef, eventBusRef,
  layout, status, showingOverview, overviewDocument, pageOne, selectionPopup, actionRef, loupeEnabled }: {
  curlRef: PdfCurlRef;
  stageRef: RefObject<HTMLDivElement | null>; containerRef: RefObject<HTMLDivElement | null>;
  pdfViewerRef: RefObject<PDFViewerInstance | null>; eventBusRef: RefObject<EventBus | null>;
  layout: ReaderLayoutMode; status: "loading" | "ready" | "error"; showingOverview: boolean;
  overviewDocument: { pdf: PDFDocumentProxy; generation: number } | null;
  pageOne?: number | null; selectionPopup: SelectionPopup | null; actionRef: RefObject<object | null>;
  loupeEnabled: boolean;
}) {
  // Selection changes affect admission, not the installed curl's lifetime.
  const selectionPopupRef = useRef(selectionPopup);
  useLayoutEffect(() => { selectionPopupRef.current = selectionPopup; }, [selectionPopup]);
  useLayoutEffect(() => {
    const stage = stageRef.current, container = containerRef.current;
    const viewer = pdfViewerRef.current, bus = eventBusRef.current;
    if (layout !== "double" || status !== "ready" || showingOverview || !overviewDocument || !stage || !container || !viewer || !bus) return;
    const curl = installPdfPageCurl({ stage, container, viewer, pdf: overviewDocument.pdf, pageOne,
      canStart: () => !stage.closest('[data-sidebar-animating="true"]') && !stage.dataset.bookLeafTransfer && !stage.dataset.bookLeafCurling && !actionRef.current && !selectionPopupRef.current && !document.querySelector('dialog[open], [aria-modal="true"]'),
      onNavigate: (index) => viewer.scrollPageIntoView({ pageNumber: index }),
      subscribe: (event, callback) => { bus.on(event, callback); return () => bus.off(event, callback); },
    });
    curlRef.current = curl;
    return () => { curlRef.current = null; curl.dispose(); };
  }, [layout, status, showingOverview, overviewDocument, pageOne, stageRef, containerRef, pdfViewerRef, eventBusRef, actionRef, curlRef]);

  useLayoutEffect(() => {
    const stage = stageRef.current, container = containerRef.current;
    if (!loupeEnabled || layout !== "double" || status !== "ready" || showingOverview || !stage || !container) return;
    return installPdfLoupe(stage, container);
  }, [loupeEnabled, layout, status, showingOverview, overviewDocument, stageRef, containerRef]);
}
