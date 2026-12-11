import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { PDFViewer as PDFViewerInstance } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import type { ReaderLayoutMode } from "./pdfViewerContract";
import { pdfScrollMode, pdfSpreadMode, spreadForLayout, readerFitScale, continuousFitScale } from "./readerPageLayout";
import { MIN_SCALE, MAX_SCALE } from "./pdfZoomLimits";

export function applyPageLayout(viewer: PDFViewerInstance, layout: ReaderLayoutMode, page = viewer.currentPageNumber, pageOne?: number | null) {
  const scrollMode = layout === "continuous" ? pdfScrollMode.vertical : pdfScrollMode.page;
  const spreadMode = spreadForLayout(layout, pageOne);
  if (viewer.spreadMode !== spreadMode && spreadMode === pdfSpreadMode.none) viewer.spreadMode = spreadMode;
  if (viewer.scrollMode !== scrollMode) viewer.scrollMode = scrollMode;
  if (viewer.spreadMode !== spreadMode) viewer.spreadMode = spreadMode;
  // Fit the requested physical page, not the page that happened to be visible
  // before this layout change. Keep the same page after PDF.js rebuilds a spread.
  if (viewer.currentPageNumber !== page) viewer.currentPageNumber = page;
  viewer.currentScaleValue = readerFitScale(layout);
  viewer.scrollPageIntoView({ pageNumber: page });
}

/** Presentation-owned viewport geometry. The caller owns the document and PDF.js viewer lifetime. */
export function usePdfViewport({ layout, pageOne, containerRef, pdfViewerRef }: {
  layout: ReaderLayoutMode; pageOne?: number | null;
  containerRef: RefObject<HTMLDivElement | null>; pdfViewerRef: RefObject<PDFViewerInstance | null>;
}) {
  const scaleModeRef = useRef<"fit" | "custom">("fit");
  const [scaleMode, setScaleMode] = useState<"fit" | "custom">("fit");
  const widestPageRef = useRef(0);
  const admitPageWidth = useCallback((viewer: PDFViewerInstance, index: number) => {
    const view = viewer.getPageView(index);
    // Width at viewer scale 1 (viewport includes PDF.js's CSS unit conversion).
    const width = view && view.scale > 0 ? view.viewport.width / view.scale : 0;
    if (Number.isFinite(width) && width > 0) widestPageRef.current = Math.max(widestPageRef.current, width);
  }, []);
  const measurePageWidths = useCallback((viewer: PDFViewerInstance) => {
    for (let index = 0; index < viewer.pagesCount; index++) admitPageWidth(viewer, index);
  }, [admitPageWidth]);
  const applyFit = useCallback((viewer: PDFViewerInstance, mode: ReaderLayoutMode) => {
    const container = containerRef.current;
    if (mode !== "continuous" || !container) {
      viewer.currentScaleValue = readerFitScale(mode);
      return;
    }
    const first = viewer.getPageView(0)?.div;
    const style = first && getComputedStyle(first);
    const inset = style ? (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0) + 2 : 20;
    const next = continuousFitScale(container.clientWidth, widestPageRef.current, inset);
    if (next === undefined) viewer.currentScaleValue = readerFitScale(mode);
    else if (Math.abs(viewer.currentScale - next) > 0.00001) viewer.currentScale = next;
    container.scrollLeft = 0;
  }, [containerRef]);
  const layoutRef = useRef(layout);
  const pageOneRef = useRef(pageOne);
  const pagesReadyRef = useRef(false);
  const layoutKey = `${layout}:${spreadForLayout(layout, pageOne)}`;
  const [prevLayoutKey, setPrevLayoutKey] = useState(layoutKey);
  if (prevLayoutKey !== layoutKey) {
    setPrevLayoutKey(layoutKey);
    setScaleMode("fit");
  }
  useLayoutEffect(() => {
    const changed = layoutRef.current !== layout || spreadForLayout(layout, pageOneRef.current) !== spreadForLayout(layout, pageOne);
    layoutRef.current = layout;
    pageOneRef.current = pageOne;
    const viewer = pdfViewerRef.current;
    if (changed && viewer?.pdfDocument && pagesReadyRef.current) {
      // A layout change resets the automatic fit, not the document or page identity.
      scaleModeRef.current = "fit";
      applyPageLayout(viewer, layout, viewer.currentPageNumber, pageOne);
      applyFit(viewer, layout);
    }
  }, [layout, pageOne, applyFit, pdfViewerRef]);
  function adjustZoom(delta: number) {
    const viewer = pdfViewerRef.current;
    if (!viewer) return;
    scaleModeRef.current = "custom";
    setScaleMode("custom");
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number((viewer.currentScale + delta).toFixed(2))));
    viewer.currentScale = next;
    if (layoutRef.current === "double") centerDoublePage();
  }

  function centerDoublePage() {
    const container = containerRef.current;
    if (!container) return;
    container.scrollLeft = Math.max(0, (container.scrollWidth - container.clientWidth) / 2);
    container.scrollTop = Math.max(0, (container.scrollHeight - container.clientHeight) / 2);
  }

  function fitWidth() {
    const viewer = pdfViewerRef.current;
    if (!viewer) return;
    scaleModeRef.current = "fit";
    setScaleMode("fit");
    applyFit(viewer, layoutRef.current);
    if (layoutRef.current === "double") centerDoublePage();
  }

  return { scaleMode, scaleModeRef, setScaleMode, widestPageRef, admitPageWidth, measurePageWidths,
    applyFit, layoutRef, pageOneRef, pagesReadyRef, adjustZoom, fitWidth };
}
