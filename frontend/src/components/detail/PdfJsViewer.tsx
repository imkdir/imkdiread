import { PdfLoadingSkeleton } from "./PdfLoadingSkeleton";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFViewer as PDFViewerInstance } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import { AppIcon } from "../AppIcon";
import { closeActiveBookmark } from "../../ui/panel";
import {
  extractTextInViewportBand,
  loadPdfViewerModule,
  openPdfDocument,
} from "../../services/pdfJsRuntime";
import { normalizeQuoteText } from "../../utils/quoteText";
import type { CapturedQuote, PdfBandCapture } from "./PdfViewer";
import { FocusViewerContext } from "./FocusGuide";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import "./PdfJsViewer.css";

interface SelectionPopup {
  quote: string;
  pageNumber: number | null;
  x: number;
  y: number;
  placement: "above" | "below";
  isSingleWord: boolean;
}

interface HighlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const EDGE_PUNCTUATION_RE = /^[\s"'“”‘’()[\]{}.,;:!?—–-]+|[\s"'“”‘’()[\]{}.,;:!?—–-]+$/g;
const CJK_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function isSingleWordSelection(text: string): boolean {
  const cleaned = text.replace(/\s+/g, " ").trim().replace(EDGE_PUNCTUATION_RE, "");
  if (!cleaned || /\s/.test(cleaned) || !/\p{L}/u.test(cleaned)) return false;
  if (CJK_SCRIPT_RE.test(cleaned) && Array.from(cleaned).length > 8) return false;
  return true;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function computeMergedSelectionRects(
  range: Range,
  container: HTMLElement,
  stageRect: DOMRect,
): {
  highlightRects: HighlightRect[];
  visibleBounds: { left: number; right: number; top: number; bottom: number } | null;
} {
  const maxRectHeight = Math.min(stageRect.height * 0.45, 240);
  const rawRects = Array.from(range.getClientRects()).filter(
    (rect) =>
      rect.width > 0.5 &&
      rect.height > 0.5 &&
      rect.height < maxRectHeight &&
      !(rect.height > rect.width * 6 && rect.height > 80),
  );
  if (rawRects.length === 0) {
    return { highlightRects: [], visibleBounds: null };
  }

  const sorted = [...rawRects].sort((a, b) => a.top - b.top || a.left - b.left);
  type RawLine = { rects: DOMRect[]; midY: number; height: number };
  const lines: RawLine[] = [];

  for (const rect of sorted) {
    const rectMidY = rect.top + rect.height / 2;
    let targetLine: RawLine | undefined;
    for (const line of lines) {
      const tolerance = Math.max(line.height, rect.height) * 0.55;
      if (Math.abs(rectMidY - line.midY) <= tolerance) {
        targetLine = line;
        break;
      }
      const lineTop = line.midY - line.height / 2;
      const lineBottom = line.midY + line.height / 2;
      const overlap = Math.min(lineBottom, rect.bottom) - Math.max(lineTop, rect.top);
      if (overlap > Math.min(line.height, rect.height) * 0.35) {
        targetLine = line;
        break;
      }
    }
    if (targetLine) {
      targetLine.rects.push(rect);
      targetLine.midY = median(targetLine.rects.map((item) => item.top + item.height / 2));
      targetLine.height = median(targetLine.rects.map((item) => item.height));
    } else {
      lines.push({ rects: [rect], midY: rectMidY, height: rect.height });
    }
  }

  type ViewportRect = { left: number; right: number; top: number; bottom: number };
  const mergedLines: ViewportRect[][] = [];

  for (const line of lines) {
    const lineTop = median(line.rects.map((item) => item.top)) - 1;
    const lineBottom = median(line.rects.map((item) => item.bottom)) + 1;
    const lineHeight = Math.max(lineBottom - lineTop, 8);
    const byLeft = [...line.rects].sort((a, b) => a.left - b.left);
    const segments: ViewportRect[] = [];

    for (const rect of byLeft) {
      const prev = segments[segments.length - 1];
      if (prev && rect.left - prev.right <= lineHeight * 1.1) {
        prev.right = Math.max(prev.right, rect.right);
      } else {
        segments.push({ left: rect.left, right: rect.right, top: lineTop, bottom: lineBottom });
      }
    }
    mergedLines.push(segments);
  }

  mergedLines.sort((a, b) => a[0].top - b[0].top);
  for (let index = 1; index < mergedLines.length; index++) {
    const prevLine = mergedLines[index - 1];
    const currLine = mergedLines[index];
    if (prevLine[0].bottom > currLine[0].top) {
      const mid = (prevLine[0].bottom + currLine[0].top) / 2;
      for (const seg of prevLine) seg.bottom = mid;
      for (const seg of currLine) seg.top = mid;
    }
  }

  const containerRect = container.getBoundingClientRect();
  const scrollLeft = container.scrollLeft;
  const scrollTop = container.scrollTop;
  const highlightRects: HighlightRect[] = [];
  const allViewportRects: ViewportRect[] = [];

  for (const segments of mergedLines) {
    for (const seg of segments) {
      const width = seg.right - seg.left;
      const height = seg.bottom - seg.top;
      if (width <= 0.5 || height <= 0.5) continue;
      allViewportRects.push(seg);
      highlightRects.push({
        left: seg.left - containerRect.left + scrollLeft,
        top: seg.top - containerRect.top + scrollTop,
        width,
        height,
      });
    }
  }

  const visible = allViewportRects.filter(
    (rect) => rect.bottom > stageRect.top && rect.top < stageRect.bottom,
  );
  const anchorRects = visible.length > 0 ? visible : allViewportRects;
  if (anchorRects.length === 0) {
    return { highlightRects, visibleBounds: null };
  }

  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const rect of anchorRects) {
    if (rect.left < left) left = rect.left;
    if (rect.right > right) right = rect.right;
    if (rect.top < top) top = rect.top;
    if (rect.bottom > bottom) bottom = rect.bottom;
  }

  return { highlightRects, visibleBounds: { left, right, top, bottom } };
}

const MIN_SCALE = 0.4;
const MAX_SCALE = 3.0;
const SCALE_STEP = 0.15;

export default function PdfJsViewer({
  viewerUrl,
  blob,
  onCaptureQuote,
  onSaveQuote,
  onLookupWord,
  onPageChange,
  onRegisterBandCapture,
  onFallbackToBuiltin,
}: {
  viewerUrl: string;
  blob?: Blob;
  onCaptureQuote?: (captured: CapturedQuote) => void;
  onSaveQuote?: (captured: CapturedQuote) => Promise<void> | void;
  onLookupWord?: (text: string) => void;
  onPageChange?: (page: number, pageCount: number) => void;
  onRegisterBandCapture?: (handle: PdfBandCapture | null) => void;
  onFallbackToBuiltin?: () => void;
}) {
  const focusGuide = useContext(FocusViewerContext);
  const rootRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerElRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusFind = useRef(false);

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

  useLayoutEffect(() => {
    const root = rootRef.current;
    const toolbar = toolbarRef.current;
    const stage = stageRef.current;
    if (!focusGuide || !root || !toolbar || !stage) return;
    const measure = () => focusGuide.reportHeader({
      toolbar: toolbar.getBoundingClientRect().height,
      total: stage.getBoundingClientRect().top - root.getBoundingClientRect().top,
    });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(toolbar);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [focusGuide, findOpen]);

  useLayoutEffect(() => () => focusGuide?.reportHeader(null), [focusGuide]);

  const [selectionPopup, setSelectionPopup] = useState<SelectionPopup | null>(null);
  const [highlightRects, setHighlightRects] = useState<HighlightRect[]>([]);
  const [savingSelection, setSavingSelection] = useState(false);

  const clearSelectionPopup = useCallback(() => {
    setSelectionPopup(null);
  }, []);

  const clearSelectionState = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    setSelectionPopup(null);
    setHighlightRects([]);
  }, []);

  useEffect(() => {
    setPageInput(String(page));
  }, [page]);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let pdfViewer: PDFViewerInstance | undefined;
    let findFrame: number | undefined;
    let linkService: InstanceType<typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs").PDFLinkService> | undefined;
    const viewerEl = viewerElRef.current;

    setStatus("loading");
    setErrorMessage("");
    setSelectionPopup(null);
    setHighlightRects([]);
    pendingFocusFind.current = false;
    setNumPages(0);
    setPage(1);
    scaleModeRef.current = "page-width";

    async function mount() {
      const container = containerRef.current;
      if (!container || !viewerEl) return;

      // Document/worker admission does not depend on the viewer UI module.
      // Attach rejection handlers to both promises immediately, including
      // when navigation cancels before either has finished.
      const { task, initialPage } = openPdfDocument(viewerUrl, blob, true);
      loadingTask = task;
      const [mod, doc] = await Promise.all([loadPdfViewerModule(), task.promise]);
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

      let requestedPage = initialPage;
      let pagesInitialized = false;
      eventBus.on("pagesinit", () => {
        if (cancelled) return;
        viewer.currentScaleValue = "page-width";
        const target = Math.min(Math.max(1, requestedPage), viewer.pagesCount || 1);
        viewer.scrollPageIntoView({ pageNumber: target });
        pagesInitialized = true;
        setPage(target);
        setScale(viewer.currentScale);
        setStatus("ready");
        onPageChangeRef.current?.(target, viewer.pagesCount || 0);
      });

      eventBus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => {
        if (cancelled || !pagesInitialized) return;
        setPage(pageNumber);
        onPageChangeRef.current?.(pageNumber, viewer.pagesCount || 0);
      });

      eventBus.on("scalechanging", ({ scale: nextScale }: { scale: number }) => {
        if (cancelled) return;
        setScale(nextScale);
        window.requestAnimationFrame(() => {
          if (cancelled) return;
          const stage = stageRef.current;
          const selection = window.getSelection();
          if (!stage || !selection || selection.isCollapsed || selection.rangeCount === 0) {
            setHighlightRects([]);
            return;
          }
          const range = selection.getRangeAt(0);
          if (!container.contains(range.commonAncestorContainer)) return;
          const { highlightRects: nextRects } = computeMergedSelectionRects(
            range,
            container,
            stage.getBoundingClientRect(),
          );
          setHighlightRects(nextRects);
        });
      });

      eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: { current: number; total: number } }) => {
        if (!cancelled) setFindCount(matchesCount);
      });

      // PDF.js owns matching, selection, and the initial scroll. Reposition only
      // the selected match of an explicit find request, after its text layer
      // has received the highlight. Never continuously pin the reader to it.
      let selectedMatch: { pageIdx: number; matchIdx: number } | undefined;
      const alignSelectedMatch = () => {
        if (!pendingFocusFind.current || !selectedMatch || cancelled) return;
        if (findFrame !== undefined) window.cancelAnimationFrame(findFrame);
        findFrame = window.requestAnimationFrame(() => {
          findFrame = undefined;
          if (cancelled || !pendingFocusFind.current || !selectedMatch) return;
          const band = focusGuide?.getBandRect();
          if (!band || band.height <= 0) { pendingFocusFind.current = false; return; }
          const current = findController.selected;
          if (current.pageIdx !== selectedMatch.pageIdx || current.matchIdx !== selectedMatch.matchIdx) return;
          const pageView = viewer.getPageView(current.pageIdx);
          const highlights = pageView?.div.querySelectorAll<HTMLElement>(".textLayer .highlight.selected");
          if (!highlights?.length) return; // Wait for the selected page's text layer.
          const rects = Array.from(highlights, element => element.getBoundingClientRect()).filter(rect => rect.height > 0);
          if (!rects.length) return;
          const top = Math.min(...rects.map(rect => rect.top));
          const bottom = Math.max(...rects.map(rect => rect.bottom));
          pendingFocusFind.current = false;
          if (top >= band.top && bottom <= band.bottom) return;
          const delta = (top + bottom - band.top - band.bottom) / 2;
          const target = Math.max(0, Math.min(container.scrollHeight - container.clientHeight, container.scrollTop + delta));
          container.scrollTop = target;
        });
      };
      eventBus.on("updatefindcontrolstate", ({ state, matchesCount }: { state: number; matchesCount?: { current: number; total: number } }) => {
        if (cancelled) return;
        if (matchesCount) setFindCount(matchesCount);
        // PDF.js FindState: FOUND=0, NOT_FOUND=1, WRAPPED=2, PENDING=3.
        if (state === 3) { selectedMatch = undefined; return; }
        if (state === 1) { pendingFocusFind.current = false; selectedMatch = undefined; return; }
        if (state !== 0 && state !== 2) return;
        const { pageIdx, matchIdx } = findController.selected;
        if (pageIdx < 0 || matchIdx < 0) return;
        selectedMatch = { pageIdx, matchIdx };
        alignSelectedMatch();
      });
      eventBus.on("updatetextlayermatches", ({ pageIndex }: { pageIndex: number }) => {
        if (pageIndex === -1 || pageIndex === selectedMatch?.pageIdx) alignSelectedMatch();
      });
      eventBus.on("textlayerrendered", ({ pageNumber }: { pageNumber: number }) => {
        if (pageNumber - 1 === selectedMatch?.pageIdx) alignSelectedMatch();
      });

      resizeObserver = new ResizeObserver(() => {
        if (!cancelled && scaleModeRef.current === "page-width" && pdfViewerRef.current?.pdfDocument) {
          pdfViewerRef.current.currentScaleValue = "page-width";
        }
      });
      resizeObserver.observe(container);

      setNumPages(doc.numPages);
      links.setDocument(doc, null);
      viewer.setDocument(doc);

      onRegisterBandCaptureRef.current?.({
        captureViewportBand: (bandTop, bandBottom) => extractTextInViewportBand(viewer, bandTop, bandBottom),
        goToPage: (nextPage) => {
          if (!pagesInitialized) { requestedPage = nextPage; return; }
          if (!viewer.pagesCount) return;
          viewer.scrollPageIntoView({ pageNumber: Math.min(Math.max(1, nextPage), viewer.pagesCount) });
        },
      });
    }

    void mount().catch((cause) => {
      if (cancelled) return;
      void loadingTask?.destroy().catch(() => {});
      loadingTask = undefined;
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
      pendingFocusFind.current = false;
      if (findFrame !== undefined) window.cancelAnimationFrame(findFrame);
      onRegisterBandCaptureRef.current?.(null);
      resizeObserver?.disconnect();
      pdfViewerRef.current = null;
      eventBusRef.current = null;
      pdfViewer?.setDocument(null as unknown as PDFDocumentProxy);
      viewerEl?.replaceChildren();
      linkService?.setDocument(null, null);
      void loadingTask?.destroy().catch(() => {});
    };
  }, [blob, focusGuide, reloadToken, viewerUrl]);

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
      const snapshot = getSelectionSnapshot();
      if (!snapshot) {
        setHighlightRects([]);
        setSelectionPopup(null);
        return;
      }
      setHighlightRects(snapshot.nextRects);
    };

    const updateSelection = () => {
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

      const singleWord = isSingleWordSelection(quote);
      if (singleWord ? !onLookupWord : !onCaptureQuote && !onSaveQuote) {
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

      const { left, right, top, bottom } = snapshot.visibleBounds;
      const rawX = (left + right) / 2 - snapshot.stageRect.left;
      const x = Math.min(Math.max(rawX, 84), Math.max(84, snapshot.stageRect.width - 84));
      const spaceAbove = top - snapshot.stageRect.top;
      const placement: "above" | "below" = spaceAbove >= 44 ? "above" : "below";
      const y = placement === "above"
        ? spaceAbove - 8
        : Math.min(bottom - snapshot.stageRect.top + 8, Math.max(8, snapshot.stageRect.height - 40));

      setSelectionPopup({ quote, pageNumber, x, y, placement, isSingleWord: singleWord });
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
      if (event.key === "Escape") {
        setSelectionPopup(null);
        return;
      }
      scheduleSelectionUpdate();
    };

    const handleSelectionChange = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        setHighlightRects([]);
        setSelectionPopup(null);
        return;
      }
      scheduleHighlightSync();
    };

    const handleScroll = () => {
      if (popupFrameId !== null) {
        window.cancelAnimationFrame(popupFrameId);
        popupFrameId = null;
      }
      clearSelectionPopup();
    };

    container.addEventListener("pointerup", scheduleSelectionUpdate);
    container.addEventListener("dblclick", scheduleSelectionUpdate);
    container.addEventListener("keyup", handleKeyUp);
    container.addEventListener("scroll", handleScroll, { passive: true });
    document.addEventListener("selectionchange", handleSelectionChange);
    return () => {
      if (highlightFrameId !== null) window.cancelAnimationFrame(highlightFrameId);
      if (popupFrameId !== null) window.cancelAnimationFrame(popupFrameId);
      container.removeEventListener("pointerup", scheduleSelectionUpdate);
      container.removeEventListener("dblclick", scheduleSelectionUpdate);
      container.removeEventListener("keyup", handleKeyUp);
      container.removeEventListener("scroll", handleScroll);
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, [clearSelectionPopup, onCaptureQuote, onLookupWord, onSaveQuote]);

  function dispatchFind(query: string, findPrevious = false, again = false) {
    pendingFocusFind.current = Boolean(query.trim()) && Boolean(focusGuide?.getBandRect());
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
    pendingFocusFind.current = false;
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
      if (selectionPopup || highlightRects.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        clearSelectionState();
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
    clearSelectionState();
    onCaptureQuote({ quote, pageNumber });
  }

  async function handleSaveSelection() {
    if (!selectionPopup || !onSaveQuote || savingSelection) return;
    const { quote, pageNumber } = selectionPopup;
    setSavingSelection(true);
    try {
      await onSaveQuote({ quote, pageNumber });
      clearSelectionState();
    } finally {
      setSavingSelection(false);
    }
  }

  function handleLookupSelection() {
    if (!selectionPopup || !onLookupWord) return;
    const { quote } = selectionPopup;
    clearSelectionState();
    onLookupWord(quote);
  }

  return (
    <div ref={rootRef} className="pdfjs-viewer" onKeyDown={handleRootKeyDown}>
      <div ref={toolbarRef} className="pdfjs-viewer__toolbar" role="toolbar" aria-label="PDF controls">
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
        <div ref={containerRef} className="pdfjs-viewer__container" onClick={() => {
          // Do not dismiss a panel while the reader is selecting a passage.
          const selection = window.getSelection();
          if (!selection || selection.isCollapsed) closeActiveBookmark();
        }}>
          <div ref={viewerElRef} className="pdfViewer" />
          {highlightRects.length > 0 && (
            <div className="pdfjs-viewer__highlight-layer" aria-hidden="true">
              {highlightRects.map((rect, index) => (
                <div
                  key={index}
                  className="pdfjs-viewer__highlight-rect"
                  style={{
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    height: rect.height,
                  }}
                />
              ))}
            </div>
          )}
        </div>

        {status === "loading" && (
          <div className="pdfjs-viewer__overlay pdfjs-viewer__overlay--loading">
            <PdfLoadingSkeleton />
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
            {selectionPopup.isSingleWord ? (
              onLookupWord && (
                <button
                  type="button"
                  className="pdfjs-viewer__pill-btn"
                  onClick={handleLookupSelection}
                >
                  <AppIcon name="dictionary" size={13} />
                  <span>Look up</span>
                </button>
              )
            ) : (
              <>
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
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
