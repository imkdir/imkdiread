import { useEffect, type RefObject, type Dispatch, type SetStateAction } from "react";
import type { PDFViewer as PDFViewerInstance } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import type { PdfViewerProps, ReaderLayoutMode } from "./pdfViewerContract";
import type { SavedQuoteAnchor, SavedHighlightAnchor } from "./savedQuoteUnderlines";
import { resolveQuoteExtension } from "./quoteSelectionRange";
import { normalizeQuoteText } from "../../utils/quoteText";
import { computeMergedSelectionRects, type HighlightRect } from "./pdfSelectionGeometry";
import type { SelectionPopup } from "./PdfSelectionOverlay";

interface SelectionInteraction extends Pick<PdfViewerProps, "onCaptureQuote" | "onLookupWord" | "onSaveQuote" | "onSavedQuoteAction" | "onHighlight" | "onUpdateHighlight" | "onDeleteHighlight"> {
  containerRef: RefObject<HTMLDivElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  pdfViewerRef: RefObject<PDFViewerInstance | null>;
  quoteAnchorsRef: RefObject<Map<number, SavedQuoteAnchor[]>>;
  highlightAnchorsRef: RefObject<Map<number, SavedHighlightAnchor[]>>;
  actionRef: RefObject<object | null>;
  savedPopupRef: RefObject<boolean>;
  layoutRef: RefObject<ReaderLayoutMode>;
  scaleModeRef: RefObject<"fit" | "custom">;
  setHighlightRects: Dispatch<SetStateAction<HighlightRect[]>>;
  setSelectionPopup: Dispatch<SetStateAction<SelectionPopup | null>>;
  clearSelectionPopup: () => void;
}

/** Native selection listeners and geometry; the viewer retains action execution and document identity. */
export function usePdfSelectionInteraction({ containerRef, stageRef, pdfViewerRef, quoteAnchorsRef, highlightAnchorsRef,
  actionRef, savedPopupRef, layoutRef, scaleModeRef, setHighlightRects, setSelectionPopup,
  clearSelectionPopup, onCaptureQuote, onLookupWord, onSaveQuote, onSavedQuoteAction, onHighlight, onUpdateHighlight, onDeleteHighlight }: SelectionInteraction) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let highlightFrameId: number | null = null;
    let popupFrameId: number | null = null;

    const getSelectionSnapshot = () => {
      const selection = window.getSelection();
      const stage = stageRef.current;
      if (!selection || selection.isCollapsed || !stage || selection.rangeCount === 0) {
        return null;
      }

      const range = selection.getRangeAt(0);
      if (!container.contains(range.commonAncestorContainer)) {
        return null;
      }

      const stageRect = stage.getBoundingClientRect();
      const { highlightRects: nextRects, visibleBounds } = computeMergedSelectionRects(
        range,
        container,
        stageRect,
      );
      return { selection, range, stageRect, nextRects, visibleBounds };
    };

    const syncHighlight = () => {
      if (actionRef.current || savedPopupRef.current) return;
      const snapshot = getSelectionSnapshot();
      if (!snapshot) {
        setHighlightRects([]);
        setSelectionPopup(null);
        return;
      }
      setHighlightRects(snapshot.nextRects);
    };

    const updateSelection = () => {
      if (actionRef.current) return;
      savedPopupRef.current = false;
      const snapshot = getSelectionSnapshot();
      if (!snapshot || !snapshot.visibleBounds) {
        setHighlightRects([]);
        setSelectionPopup(null);
        return;
      }

      setHighlightRects(snapshot.nextRects);

      const quote = normalizeQuoteText(snapshot.selection.toString());
      if (!quote) {
        setSelectionPopup(null);
        return;
      }

      const startElement =
        snapshot.range.startContainer instanceof Element
          ? snapshot.range.startContainer
          : snapshot.range.startContainer.parentElement;
      const pageEl = startElement?.closest<HTMLElement>(".page[data-page-number]");
      const parsedPage = pageEl?.dataset.pageNumber ? Number.parseInt(pageEl.dataset.pageNumber, 10) : NaN;
      const pageNumber = Number.isInteger(parsedPage) && parsedPage > 0
        ? parsedPage
        : pdfViewerRef.current?.currentPageNumber ?? null;

      const layer = pageEl?.querySelector<HTMLElement>(".textLayer");
      const extension = onSaveQuote && layer && pageNumber ? resolveQuoteExtension(snapshot.range, layer, quoteAnchorsRef.current.get(pageNumber) ?? []) : undefined;
      if (!onLookupWord && !onCaptureQuote && !onSaveQuote && !onHighlight) {
        setSelectionPopup(null);
        return;
      }
      const { left, right, top, bottom } = snapshot.visibleBounds;
      const containerRect = container.getBoundingClientRect();
      const rawX = (left + right) / 2 - snapshot.stageRect.left;
      const halfPill = Math.min(42, containerRect.width / 2);
      const minX = containerRect.left - snapshot.stageRect.left + halfPill;
      const maxX = Math.max(minX, containerRect.right - snapshot.stageRect.left - halfPill);
      const x = Math.min(Math.max(rawX, minX), maxX);
      const spaceAbove = top - snapshot.stageRect.top;
      const placement: "above" | "below" = spaceAbove >= 48 ? "above" : "below";
      const y = placement === "above"
        ? spaceAbove - 8
        : Math.min(bottom - snapshot.stageRect.top + 8, Math.max(8, snapshot.stageRect.height - 40));

      // The outer frame owns the overlay above the Reading Guide. Convert
      // stage-local coordinates without changing the PDF layout containment.
      const frame = stageRef.current?.closest<HTMLElement>(".detail-pdf-frame-wrapper");
      const frameRect = frame?.getBoundingClientRect() ?? snapshot.stageRect;
      setSelectionPopup({ quote, pageNumber,
        x: x + snapshot.stageRect.left - frameRect.left,
        y: y + snapshot.stageRect.top - frameRect.top,
        placement, extension });
    };

    const scheduleHighlightSync = () => {
      if (highlightFrameId !== null) window.cancelAnimationFrame(highlightFrameId);
      highlightFrameId = window.requestAnimationFrame(() => {
        highlightFrameId = null;
        syncHighlight();
      });
    };

    const scheduleSelectionUpdate = () => {
      if (popupFrameId !== null) window.cancelAnimationFrame(popupFrameId);
      popupFrameId = window.requestAnimationFrame(() => {
        popupFrameId = null;
        updateSelection();
      });
    };

    const handleKeyUp = (event: globalThis.KeyboardEvent) => {
      if (actionRef.current) return;
      if (event.key === "Escape") {
        clearSelectionPopup();
        return;
      }
      scheduleSelectionUpdate();
    };

    const handleSelectionChange = () => {
      if (actionRef.current) return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        setHighlightRects([]);
        if (!savedPopupRef.current) setSelectionPopup(null);
        return;
      }
      if (savedPopupRef.current) {
        // A new native range replaces the saved annotation action target.
        setSelectionPopup(current => current?.highlightId !== undefined ? null : current);
      }
      savedPopupRef.current = false;
      scheduleHighlightSync();
    };

    const handleScroll = () => {
      if (layoutRef.current === "continuous" && scaleModeRef.current === "fit" && container.scrollLeft !== 0) container.scrollLeft = 0;
      if (popupFrameId !== null) {
        window.cancelAnimationFrame(popupFrameId);
        popupFrameId = null;
      }
      clearSelectionPopup();
    };

    let pointerStart: { x: number; y: number; id: number } | undefined;
    const handlePointerDown = (event: PointerEvent) => {
      pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (actionRef.current) return;
      const start = pointerStart; pointerStart = undefined;
      const selection = window.getSelection();
      const hitTestOverlay = <T extends SavedQuoteAnchor>(
        overlay: HTMLElement | null | undefined,
        selector: string,
        datasetKey: "quoteId" | "highlightId",
        anchors: readonly T[] | undefined,
      ) => {
        const stage = stageRef.current;
        if (!overlay || !stage || !anchors?.length) return undefined;
        const height = overlay.getBoundingClientRect().height;
        const hits = Array.from(overlay.querySelectorAll<HTMLElement>(selector)).flatMap(mark => {
          const rect = mark.getBoundingClientRect();
          const lineHeight = Number(mark.dataset.hitHeight) * height / 100;
          return event.clientX >= rect.left - 2 && event.clientX <= rect.right + 2 && event.clientY >= rect.bottom - lineHeight - 2 && event.clientY <= rect.bottom + 5 ? [{ id: Number(mark.dataset[datasetKey]), rect }] : [];
        });
        const ids = new Set(hits.map(hit => hit.id));
        const hit = ids.size === 1 ? hits[0] : undefined;
        const anchor = hit && anchors.find(item => item.id === hit.id);
        return hit && anchor ? { hit, anchor } : undefined;
      };
      if ((!selection || selection.isCollapsed) && start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 6) {
        const pageElement = event.target instanceof Element ? event.target.closest<HTMLElement>(".page[data-page-number]") : null;
        const page = Number(pageElement?.dataset.pageNumber);
        const stage = stageRef.current;
        const quoteHit = onSavedQuoteAction
          ? hitTestOverlay(pageElement?.querySelector<HTMLElement>(".pdfjs-saved-quote-underlines"), "[data-quote-id]", "quoteId", quoteAnchorsRef.current.get(page))
          : undefined;
        const highlightHit = !quoteHit && (onUpdateHighlight || onDeleteHighlight)
          ? hitTestOverlay(pageElement?.querySelector<HTMLElement>(".pdfjs-saved-highlight-underlines"), "[data-highlight-id]", "highlightId", highlightAnchorsRef.current.get(page))
          : undefined;
        const matched = quoteHit ?? highlightHit;
        if (matched && stage) {
          const bounds = stage.getBoundingClientRect();
          const containerRect = container.getBoundingClientRect();
          const frame = stage.closest<HTMLElement>(".detail-pdf-frame-wrapper")?.getBoundingClientRect() ?? bounds;
          const inset = Math.min(56, containerRect.width / 2);
          const minX = containerRect.left + inset;
          const maxX = Math.max(minX, containerRect.right - inset);
          const x = Math.min(Math.max(event.clientX, minX), maxX);
          const placement = event.clientY - bounds.top >= 48 ? "above" : "below";
          const y = placement === "above" ? Math.max(bounds.top + 40, event.clientY - 12) : Math.min(bounds.bottom - 40, matched.hit.rect.bottom + 8);
          // A collapsed click activates the saved annotation, not a native
          // selection. Retire queued range updates before presenting it.
          if (highlightFrameId !== null) {
            window.cancelAnimationFrame(highlightFrameId);
            highlightFrameId = null;
          }
          if (popupFrameId !== null) {
            window.cancelAnimationFrame(popupFrameId);
            popupFrameId = null;
          }
          savedPopupRef.current = true;
          setHighlightRects([]);
          setSelectionPopup({
            quote: matched.anchor.text,
            pageNumber: page,
            ...(quoteHit ? { savedId: matched.anchor.id } : highlightHit ? {
              highlightId: highlightHit.anchor.id,
              highlightAppearance: { style: highlightHit.anchor.style, color: highlightHit.anchor.color },
              highlightPalette: true,
            } : {}),
            placement,
            x: x - frame.left,
            y: y - frame.top,
          });
          return;
        }
      }
      scheduleSelectionUpdate();
    };
    const handleOutside = (event: PointerEvent) => {
      if (!savedPopupRef.current || actionRef.current || !(event.target instanceof Node)) return;
      if (!container.contains(event.target) && !(event.target instanceof Element && event.target.closest(".pdfjs-viewer__selection-pill"))) clearSelectionPopup();
    };
    container.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("pointerdown", handleOutside);
    container.addEventListener("pointerup", handlePointerUp);
    container.addEventListener("dblclick", scheduleSelectionUpdate);
    container.addEventListener("keyup", handleKeyUp);
    container.addEventListener("scroll", handleScroll, { passive: true });
    document.addEventListener("selectionchange", handleSelectionChange);
    return () => {
      if (highlightFrameId !== null) window.cancelAnimationFrame(highlightFrameId);
      if (popupFrameId !== null) window.cancelAnimationFrame(popupFrameId);
      container.removeEventListener("pointerup", handlePointerUp);
      container.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("pointerdown", handleOutside);
      container.removeEventListener("dblclick", scheduleSelectionUpdate);
      container.removeEventListener("keyup", handleKeyUp);
      container.removeEventListener("scroll", handleScroll);
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, [clearSelectionPopup, onCaptureQuote, onLookupWord, onSaveQuote, onSavedQuoteAction, onHighlight, onUpdateHighlight, onDeleteHighlight, containerRef, stageRef, pdfViewerRef, quoteAnchorsRef, highlightAnchorsRef, actionRef, savedPopupRef, layoutRef, scaleModeRef, setHighlightRects, setSelectionPopup]);
}
