import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFViewer as PDFViewerInstance } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import { AppIcon } from "../AppIcon";
import {
  extractTextInViewportBand,
  loadPdfViewerModule,
  openPdfDocument,
} from "../../services/pdfJsRuntime";
import { normalizeQuoteText } from "../../utils/quoteText";
import type { CapturedQuote, PdfBandCapture } from "./PdfViewer";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import "./PdfJsViewer.css";

interface SelectionPopup {
  quote: string;
  pageNumber: number | null;
  x: number;
  y: number;
  placement: "above" | "below";
}

const MIN_SCALE = 0.4;
const MAX_SCALE = 3.0;
const SCALE_STEP = 0.15;

export default function PdfJsViewer({
  viewerUrl,
  blob,
  onCaptureQuote,
  onSaveQuote,
  onPageChange,
  onRegisterBandCapture,
  onFallbackToBuiltin,
}: {
  viewerUrl: string;
  blob?: Blob;
  onCaptureQuote?: (captured: CapturedQuote) => void;
  onSaveQuote?: (captured: CapturedQuote) => Promise<void> | void;
  onPageChange?: (page: number, pageCount: number) => void;
  onRegisterBandCapture?: (handle: PdfBandCapture | null) => void;
  onFallbackToBuiltin?: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerElRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);

  const pdfViewerRef = useRef<PDFViewerInstance | null>(null);
  const eventBusRef = useRef<InstanceType<typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs").EventBus> | null>(null);
  const scaleModeRef = useRef<"page-width" | "custom">("page-width");
  const onRegisterBandCaptureRef = useRef(onRegisterBandCapture);
  const onPageChangeRef = useRef(onPageChange);
  const onFallbackToBuiltinRef = useRef(onFallbackToBuiltin);

  useEffect(() => {
    onRegisterBandCaptureRef.current = onRegisterBandCapture;
  }, [onRegisterBandCapture]);

  useEffect(() => {
    onPageChangeRef.current = onPageChange;
  }, [onPageChange]);

  useEffect(() => {
    onFallbackToBuiltinRef.current = onFallbackToBuiltin;
  }, [onFallbackToBuiltin]);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [reloadToken, setReloadToken] = useState(0);

  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1);

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findCount, setFindCount] = useState<{ current: number; total: number }>({ current: 0, total: 0 });

  const [selectionPopup, setSelectionPopup] = useState<SelectionPopup | null>(null);
  const [savingSelection, setSavingSelection] = useState(false);

  const clearSelectionPopup = useCallback(() => {
    setSelectionPopup(null);
  }, []);

  useEffect(() => {
    setPageInput(String(page));
  }, [page]);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let pdfViewer: PDFViewerInstance | undefined;
    let linkService: InstanceType<typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs").PDFLinkService> | undefined;
    const viewerEl = viewerElRef.current;

    setStatus("loading");
    setErrorMessage("");
    setSelectionPopup(null);
    setNumPages(0);
    setPage(1);
    scaleModeRef.current = "page-width";

    async function mount() {
      const container = containerRef.current;
      if (!container || !viewerEl) return;

      const mod = await loadPdfViewerModule();
      if (cancelled) return;

      const eventBus = new mod.EventBus();
      const links = new mod.PDFLinkService({ eventBus });
      const findController = new mod.PDFFindController({ eventBus, linkService: links });
      const viewer = new mod.PDFViewer({
        container,
        viewer: viewerEl,
        eventBus,
        linkService: links,
        findController,
        enableSelectionRendering: false,
      });

      links.setViewer(viewer);
      pdfViewer = viewer;
      linkService = links;
      pdfViewerRef.current = viewer;
      eventBusRef.current = eventBus;

      const { task, initialPage } = openPdfDocument(viewerUrl, blob);
      loadingTask = task;

      eventBus.on("pagesinit", () => {
        if (cancelled) return;
        viewer.currentScaleValue = "page-width";
        const target = Math.min(Math.max(1, initialPage), viewer.pagesCount || 1);
        viewer.currentPageNumber = target;
        setPage(target);
        setScale(viewer.currentScale);
        onPageChangeRef.current?.(target, viewer.pagesCount || 0);
      });

      eventBus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => {
        if (cancelled) return;
        setPage(pageNumber);
        onPageChangeRef.current?.(pageNumber, viewer.pagesCount || 0);
      });

      eventBus.on("scalechanging", ({ scale: nextScale }: { scale: number }) => {
        if (!cancelled) setScale(nextScale);
      });

      eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: { current: number; total: number } }) => {
        if (!cancelled) setFindCount(matchesCount);
      });

      eventBus.on("updatefindcontrolstate", ({ matchesCount }: { matchesCount?: { current: number; total: number } }) => {
        if (!cancelled && matchesCount) setFindCount(matchesCount);
      });

      resizeObserver = new ResizeObserver(() => {
        if (!cancelled && scaleModeRef.current === "page-width" && pdfViewerRef.current?.pdfDocument) {
          pdfViewerRef.current.currentScaleValue = "page-width";
        }
      });
      resizeObserver.observe(container);

      const doc = await task.promise;
      if (cancelled) {
        void task.destroy().catch(() => {});
        return;
      }

      setNumPages(doc.numPages);
      links.setDocument(doc, null);
      viewer.setDocument(doc);
      setStatus("ready");

      onRegisterBandCaptureRef.current?.({
        captureViewportBand: (bandTop, bandBottom) => extractTextInViewportBand(viewer, bandTop, bandBottom),
      });
    }

    void mount().catch((cause) => {
      if (cancelled) return;
      if (onFallbackToBuiltinRef.current) {
        onFallbackToBuiltinRef.current();
        return;
      }
      const message = cause instanceof Error ? cause.message : "Couldn’t load PDF in PDF.js.";
      setErrorMessage(message);
      setStatus("error");
    });

    return () => {
      cancelled = true;
      onRegisterBandCaptureRef.current?.(null);
      resizeObserver?.disconnect();
      pdfViewerRef.current = null;
      eventBusRef.current = null;
      pdfViewer?.setDocument(null as unknown as PDFDocumentProxy);
      viewerEl?.replaceChildren();
      linkService?.setDocument(null, null);
      void loadingTask?.destroy().catch(() => {});
    };
  }, [blob, reloadToken, viewerUrl]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let frameId: number | null = null;

    const updateSelection = () => {
      if (!onCaptureQuote && !onSaveQuote) return;
      const selection = window.getSelection();
      const stage = stageRef.current;
      if (!selection || selection.isCollapsed || !stage || selection.rangeCount === 0) {
        setSelectionPopup(null);
        return;
      }

      const range = selection.getRangeAt(0);
      if (!container.contains(range.commonAncestorContainer)) {
        setSelectionPopup(null);
        return;
      }

      const quote = normalizeQuoteText(selection.toString());
      if (!quote) {
        setSelectionPopup(null);
        return;
      }

      const startElement =
        range.startContainer instanceof Element
          ? range.startContainer
          : range.startContainer.parentElement;
      const pageEl = startElement?.closest<HTMLElement>(".page[data-page-number]");
      const parsedPage = pageEl?.dataset.pageNumber ? Number.parseInt(pageEl.dataset.pageNumber, 10) : NaN;
      const pageNumber = Number.isInteger(parsedPage) && parsedPage > 0
        ? parsedPage
        : pdfViewerRef.current?.currentPageNumber ?? null;

      const stageRect = stage.getBoundingClientRect();
      const rawRects = Array.from(range.getClientRects()).filter(
        (rect) => rect.width > 0.5 && rect.height > 0.5 && rect.height < stageRect.height * 0.85,
      );
      const visibleRects = rawRects.filter(
        (rect) => rect.bottom > stageRect.top && rect.top < stageRect.bottom,
      );
      const rects = visibleRects.length > 0 ? visibleRects : rawRects;

      if (rects.length === 0) {
        setSelectionPopup(null);
        return;
      }

      let minLeft = Infinity;
      let maxRight = -Infinity;
      let minTop = Infinity;
      let maxBottom = -Infinity;
      for (const rect of rects) {
        if (rect.left < minLeft) minLeft = rect.left;
        if (rect.right > maxRight) maxRight = rect.right;
        if (rect.top < minTop) minTop = rect.top;
        if (rect.bottom > maxBottom) maxBottom = rect.bottom;
      }

      const rawX = (minLeft + maxRight) / 2 - stageRect.left;
      const x = Math.min(Math.max(rawX, 96), Math.max(96, stageRect.width - 96));
      const spaceAbove = minTop - stageRect.top;
      const placement: "above" | "below" = spaceAbove >= 44 ? "above" : "below";
      const y = placement === "above"
        ? spaceAbove - 8
        : Math.min(maxBottom - stageRect.top + 8, Math.max(8, stageRect.height - 40));

      setSelectionPopup({ quote, pageNumber, x, y, placement });
    };

    const scheduleSelectionUpdate = () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        updateSelection();
      });
    };

    const handleKeyUp = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectionPopup(null);
        return;
      }
      scheduleSelectionUpdate();
    };

    const handleSelectionChange = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        setSelectionPopup(null);
      }
    };

    const handleScroll = () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
        frameId = null;
      }
      clearSelectionPopup();
    };

    container.addEventListener("pointerup", scheduleSelectionUpdate);
    container.addEventListener("dblclick", scheduleSelectionUpdate);
    container.addEventListener("keyup", handleKeyUp);
    container.addEventListener("scroll", handleScroll, { passive: true });
    document.addEventListener("selectionchange", handleSelectionChange);
    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      container.removeEventListener("pointerup", scheduleSelectionUpdate);
      container.removeEventListener("dblclick", scheduleSelectionUpdate);
      container.removeEventListener("keyup", handleKeyUp);
      container.removeEventListener("scroll", handleScroll);
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, [clearSelectionPopup, onCaptureQuote, onSaveQuote]);

  function dispatchFind(query: string, findPrevious = false, again = false) {
    eventBusRef.current?.dispatch("find", {
      type: again ? "again" : "",
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious,
    });
  }

  function closeFind() {
    setFindOpen(false);
    setFindCount({ current: 0, total: 0 });
    eventBusRef.current?.dispatch("findbarclose", {});
  }

  function handleRootKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      event.stopPropagation();
      setFindOpen(true);
      window.requestAnimationFrame(() => findInputRef.current?.focus());
      return;
    }
    if (event.key === "Escape") {
      if (selectionPopup) {
        event.preventDefault();
        event.stopPropagation();
        window.getSelection()?.removeAllRanges();
        setSelectionPopup(null);
        return;
      }
      if (findOpen) {
        event.preventDefault();
        event.stopPropagation();
        closeFind();
      }
    }
  }

  function goToPage(nextPage: number) {
    const viewer = pdfViewerRef.current;
    if (!viewer || numPages <= 0) return;
    const clamped = Math.min(Math.max(1, Math.trunc(nextPage)), numPages);
    viewer.currentPageNumber = clamped;
    setPage(clamped);
  }

  function commitPageInput(event: FormEvent) {
    event.preventDefault();
    const parsed = Number.parseInt(pageInput.trim(), 10);
    if (Number.isInteger(parsed) && parsed > 0) goToPage(parsed);
    else setPageInput(String(page));
  }

  function adjustZoom(delta: number) {
    const viewer = pdfViewerRef.current;
    if (!viewer) return;
    scaleModeRef.current = "custom";
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number((viewer.currentScale + delta).toFixed(2))));
    viewer.currentScale = next;
  }

  function fitWidth() {
    const viewer = pdfViewerRef.current;
    if (!viewer) return;
    scaleModeRef.current = "page-width";
    viewer.currentScaleValue = "page-width";
  }

  async function handleAskSelection() {
    if (!selectionPopup || !onCaptureQuote) return;
    const { quote, pageNumber } = selectionPopup;
    window.getSelection()?.removeAllRanges();
    setSelectionPopup(null);
    onCaptureQuote({ quote, pageNumber });
  }

  async function handleSaveSelection() {
    if (!selectionPopup || !onSaveQuote || savingSelection) return;
    const { quote, pageNumber } = selectionPopup;
    setSavingSelection(true);
    try {
      await onSaveQuote({ quote, pageNumber });
      window.getSelection()?.removeAllRanges();
      setSelectionPopup(null);
    } finally {
      setSavingSelection(false);
    }
  }

  return (
    <div ref={rootRef} className="pdfjs-viewer" onKeyDown={handleRootKeyDown}>
      <div className="pdfjs-viewer__toolbar" role="toolbar" aria-label="PDF controls">
        <div className="pdfjs-viewer__toolbar-group">
          <button
            type="button"
            className="pdfjs-viewer__btn"
            aria-label="Previous page"
            title="Previous page"
            disabled={status !== "ready" || page <= 1}
            onClick={() => goToPage(page - 1)}
          >
            <AppIcon name="chevron-up" size={16} />
          </button>
          <form className="pdfjs-viewer__page-form" onSubmit={commitPageInput}>
            <input
              type="text"
              inputMode="numeric"
              aria-label="Current page"
              className="pdfjs-viewer__page-input"
              value={pageInput}
              disabled={status !== "ready"}
              onChange={(event) => setPageInput(event.target.value)}
              onBlur={() => {
                const parsed = Number.parseInt(pageInput.trim(), 10);
                if (Number.isInteger(parsed) && parsed > 0 && parsed !== page) goToPage(parsed);
                else setPageInput(String(page));
              }}
            />
            <span className="pdfjs-viewer__page-total">/ {numPages || "–"}</span>
          </form>
          <button
            type="button"
            className="pdfjs-viewer__btn"
            aria-label="Next page"
            title="Next page"
            disabled={status !== "ready" || page >= numPages}
            onClick={() => goToPage(page + 1)}
          >
            <AppIcon name="chevron-up" size={16} style={{ transform: "rotate(180deg)" }} />
          </button>
        </div>

        <div className="pdfjs-viewer__toolbar-group">
          <button
            type="button"
            className="pdfjs-viewer__btn"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={status !== "ready" || scale <= MIN_SCALE}
            onClick={() => adjustZoom(-SCALE_STEP)}
          >
            −
          </button>
          <button
            type="button"
            className="pdfjs-viewer__btn pdfjs-viewer__zoom-label"
            aria-label="Fit page width"
            title="Fit page width"
            disabled={status !== "ready"}
            onClick={fitWidth}
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            className="pdfjs-viewer__btn"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={status !== "ready" || scale >= MAX_SCALE}
            onClick={() => adjustZoom(SCALE_STEP)}
          >
            +
          </button>
          <button
            type="button"
            className="pdfjs-viewer__btn"
            aria-label="Find in PDF"
            title="Find in PDF (⌘F)"
            aria-pressed={findOpen}
            disabled={status !== "ready"}
            onClick={() => {
              if (findOpen) closeFind();
              else {
                setFindOpen(true);
                window.requestAnimationFrame(() => findInputRef.current?.focus());
              }
            }}
          >
            <AppIcon name="search" size={15} />
          </button>
        </div>
      </div>

      {findOpen && (
        <div className="pdfjs-viewer__findbar" role="search" aria-label="Find in PDF">
          <input
            ref={findInputRef}
            type="search"
            className="pdfjs-viewer__find-input"
            aria-label="Find text"
            placeholder="Find in document…"
            value={findQuery}
            onChange={(event) => {
              const next = event.target.value;
              setFindQuery(next);
              dispatchFind(next);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                dispatchFind(findQuery, event.shiftKey, true);
              }
            }}
          />
          <span className="pdfjs-viewer__find-count">
            {findQuery ? (findCount.total > 0 ? `${findCount.current} / ${findCount.total}` : "0 matches") : ""}
          </span>
          <button
            type="button"
            className="pdfjs-viewer__btn"
            aria-label="Previous match"
            disabled={!findQuery}
            onClick={() => dispatchFind(findQuery, true, true)}
          >
            <AppIcon name="chevron-up" size={15} />
          </button>
          <button
            type="button"
            className="pdfjs-viewer__btn"
            aria-label="Next match"
            disabled={!findQuery}
            onClick={() => dispatchFind(findQuery, false, true)}
          >
            <AppIcon name="chevron-up" size={15} style={{ transform: "rotate(180deg)" }} />
          </button>
          <button
            type="button"
            className="pdfjs-viewer__btn"
            aria-label="Close find"
            onClick={closeFind}
          >
            <AppIcon name="close" size={15} />
          </button>
        </div>
      )}

      <div ref={stageRef} className="pdfjs-viewer__stage">
        <div ref={containerRef} className="pdfjs-viewer__container">
          <div ref={viewerElRef} className="pdfViewer" />
        </div>

        {status === "loading" && (
          <div className="pdfjs-viewer__overlay" role="status">
            <p>Opening PDF…</p>
          </div>
        )}

        {status === "error" && (
          <div className="pdfjs-viewer__overlay" role="alert">
            <p>{errorMessage || "Couldn’t open this PDF in PDF.js."}</p>
            <div className="pdfjs-viewer__overlay-actions">
              <button
                type="button"
                className="pdfjs-viewer__overlay-btn"
                onClick={() => setReloadToken((n) => n + 1)}
              >
                Retry
              </button>
              {onFallbackToBuiltin && (
                <button
                  type="button"
                  className="pdfjs-viewer__overlay-btn"
                  onClick={onFallbackToBuiltin}
                >
                  Use Built-in Viewer
                </button>
              )}
            </div>
          </div>
        )}

        {selectionPopup && (
          <div
            className={
              selectionPopup.placement === "below"
                ? "pdfjs-viewer__selection-pill pdfjs-viewer__selection-pill--below"
                : "pdfjs-viewer__selection-pill"
            }
            role="group"
            aria-label="Quote actions"
            style={{ left: selectionPopup.x, top: selectionPopup.y }}
            onPointerDown={(event) => event.preventDefault()}
          >
            {selectionPopup.pageNumber && (
              <span className="pdfjs-viewer__pill-page">p. {selectionPopup.pageNumber}</span>
            )}
            {onCaptureQuote && (
              <button
                type="button"
                className="pdfjs-viewer__pill-btn"
                onClick={() => void handleAskSelection()}
              >
                <AppIcon name="conversation" size={13} />
                <span>Ask</span>
              </button>
            )}
            {onSaveQuote && (
              <button
                type="button"
                className="pdfjs-viewer__pill-btn"
                disabled={savingSelection}
                onClick={() => void handleSaveSelection()}
              >
                <AppIcon name="quotation" size={13} />
                <span>{savingSelection ? "Saving…" : "Save"}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
