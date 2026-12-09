import { createPortal } from "react-dom";
import { PdfPageOverview } from "./PdfPageOverview";
import { installPdfLoupe } from "./pdfLoupe";
import { installPdfPageCurl } from "./pdfPageCurl";
import { PdfLoadingSkeleton } from "./PdfLoadingSkeleton";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFViewer as PDFViewerInstance } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import { renderSavedQuoteUnderlines, type SavedQuoteAnchor } from "./savedQuoteUnderlines";
import { resolveQuoteExtension } from "./quoteSelectionRange";
import { AppIcon, type AppIconName } from "../AppIcon";
import { PdfJsToolbar, PdfJsFindBar, PdfPageScrubber, MIN_SCALE, MAX_SCALE } from "./PdfJsControls";
import { computeMergedSelectionRects, isSingleWordSelection, type HighlightRect } from "./pdfSelectionGeometry";
import {
  extractTextInViewportBand,
  loadPdfViewerModule,
  parsePdfViewerUrl,
} from "../../services/pdfJsRuntime";
import { normalizeQuoteText } from "../../utils/quoteText";
import type { CapturedQuote, PdfBandCapture, SavedQuoteAction } from "./PdfViewer";
import { FocusViewerContext, type FocusGuideBookmark } from "./FocusGuide";
import { usePdfDocumentStore, usePersonalLibraryInstance } from "../PersonalLibraryContext";
import type { PdfSource, PdfLease } from "../../services/pdfDocumentStore";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import "./PdfJsViewer.css";
import type { ReaderLayoutMode } from "../../services/personalLibrary";
import { pdfScrollMode, pdfSpreadMode, spreadForLayout, readerFitScale, pageLayoutTargets, continuousReadingDelta, continuousFitScale } from "./readerPageLayout";

function applyPageLayout(viewer: PDFViewerInstance, layout: ReaderLayoutMode, page = viewer.currentPageNumber, pageOne?: number | null) {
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

interface SelectionPopup {
  quote: string;
  pageNumber: number | null;
  x: number;
  y: number;
  placement: "above" | "below";
  isSingleWord: boolean;
  savedId?: number;
  extension?: ReturnType<typeof resolveQuoteExtension>;
}

type Action = SavedQuoteAction | "save" | "lookup";
type Feedback = { action: Action; status: "pending" | "success" | "failure"; message?: string };

export default function PdfJsViewer({
  layout = "continuous", loupeEnabled = false,
  pageOne, onSetPageOne,
  viewerUrl,
  blob,
  savedQuoteAnchors,
  bookmarkPages,
  pageBookmark,
  onCaptureQuote,
  onSavedQuoteAction,
  onSaveQuote,
  onLookupWord,
  onPageChange,
  documentSource,
  documentRevision,
  onRegisterBandCapture,
  onFallbackToBuiltin,
}: {
  layout?: ReaderLayoutMode;
  loupeEnabled?: boolean;
  pageOne?: number | null;
  onSetPageOne?: (page: number | null) => Promise<void>;
  viewerUrl: string;
  blob?: Blob;
  savedQuoteAnchors?: readonly SavedQuoteAnchor[];
  bookmarkPages?: readonly number[];
  pageBookmark?: FocusGuideBookmark;
  onCaptureQuote?: (captured: CapturedQuote) => boolean | void | Promise<boolean | void>;
  onSavedQuoteAction?: (action: SavedQuoteAction, quoteId: number) => Promise<boolean | void>;
  onSaveQuote?: (captured: CapturedQuote) => Promise<void> | void;
  onLookupWord?: (text: string) => void;
  onPageChange?: (page: number, pageCount: number) => void;
  documentSource?: PdfSource;
  documentRevision?: string;
  onRegisterBandCapture?: (handle: PdfBandCapture | null) => void;
  onFallbackToBuiltin?: () => void;
}) {
  const store = usePdfDocumentStore();
  const library = usePersonalLibraryInstance();
  const focusGuide = useContext(FocusViewerContext);
  const rootRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerElRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusFind = useRef(false);

  const curlRef = useRef<ReturnType<typeof installPdfPageCurl> | null>(null);
  const pdfViewerRef = useRef<PDFViewerInstance | null>(null);
  const eventBusRef = useRef<InstanceType<typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs").EventBus> | null>(null);
  const clearConversationExcerpt = useRef<(() => void) | undefined>(undefined);
  const quoteAnchorsRef = useRef(new Map<number, SavedQuoteAnchor[]>());
  useLayoutEffect(() => {
    const byPage = new Map<number, SavedQuoteAnchor[]>();
    for (const anchor of savedQuoteAnchors ?? []) {
      const entries = byPage.get(anchor.page) ?? [];
      entries.push(anchor);
      byPage.set(anchor.page, entries);
    }
    const previous = quoteAnchorsRef.current;
    quoteAnchorsRef.current = byPage;
    const viewer = pdfViewerRef.current;
    if (!viewer) return;
    for (const page of new Set([...previous.keys(), ...byPage.keys()])) {
      const element = viewer.getPageView(page - 1)?.div;
      if (element) renderSavedQuoteUnderlines(element, byPage.get(page) ?? []);
    }
  }, [savedQuoteAnchors]);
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
  }, []);
  const layoutRef = useRef(layout);
  const pageOneRef = useRef(pageOne);
  const pagesReadyRef = useRef(false);
  useLayoutEffect(() => {
    const changed = layoutRef.current !== layout || spreadForLayout(layout, pageOneRef.current) !== spreadForLayout(layout, pageOne);
    layoutRef.current = layout;
    pageOneRef.current = pageOne;
    const viewer = pdfViewerRef.current;
    if (changed && viewer?.pdfDocument && pagesReadyRef.current) {
      // A layout change resets the automatic fit, not the document or page identity.
      scaleModeRef.current = "fit";
      setScaleMode("fit");
      applyPageLayout(viewer, layout, viewer.currentPageNumber, pageOne);
      applyFit(viewer, layout);
    }
  }, [layout, pageOne, applyFit]);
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
  const [overviewOpen, setOverviewOpen] = useState(false);
  const overviewOpenRef = useRef(false);
  const documentGeneration = useRef(0);
  const [overviewDocument, setOverviewDocument] = useState<{ pdf: PDFDocumentProxy; generation: number } | null>(null);
  const showingOverview = overviewOpen && status === "ready" && overviewDocument !== null;
  overviewOpenRef.current = showingOverview;
  useEffect(() => { if (showingOverview) clearConversationExcerpt.current?.(); }, [showingOverview]);

  const [findOpen, setFindOpen] = useState(false);
  const [scrubberOpen, setScrubberOpen] = useState(false);
  const scrubberId = useId();
  const scrubberTriggerRef = useRef<HTMLButtonElement>(null);
  const showScrubber = scrubberOpen && status === "ready" && numPages > 1;
  const activeBookmarks = useMemo(() => [...new Set((bookmarkPages ?? []).filter(index =>
    Number.isSafeInteger(index) && index >= 1 && index <= numPages))].sort((a, b) => a - b), [bookmarkPages, numPages]);
  const [findQuery, setFindQuery] = useState("");
  const [findCount, setFindCount] = useState<{ current: number; total: number }>({ current: 0, total: 0 });
  const wasShowingOverview = useRef(false);
  useLayoutEffect(() => {
    if (wasShowingOverview.current && !showingOverview && status === "ready" && !findOpen) {
      // Inert is removed in this commit. Return keyboard ownership to the
      // reader, not the Telescope button whose native Space activates it.
      containerRef.current?.focus({ preventScroll: true });
    }
    wasShowingOverview.current = showingOverview;
  }, [showingOverview, status, findOpen]);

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
  }, [focusGuide, findOpen, showScrubber]);

  useLayoutEffect(() => () => focusGuide?.reportHeader(null), [focusGuide]);

  const [selectionPopup, setSelectionPopup] = useState<SelectionPopup | null>(null);
  const [highlightRects, setHighlightRects] = useState<HighlightRect[]>([]);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const actionRef = useRef<object | null>(null);
  const feedbackTimer = useRef<number | undefined>(undefined);
  const savedPopupRef = useRef(false);
  useLayoutEffect(() => {
    setFeedback(null); setSelectionPopup(null); setHighlightRects([]); savedPopupRef.current = false;
    return () => { actionRef.current = null; window.clearTimeout(feedbackTimer.current); };
  }, [viewerUrl, blob, reloadToken, focusGuide, documentSource, documentRevision, store, library]);

  const clearSelectionPopup = useCallback(() => {
    if (actionRef.current) return;
    savedPopupRef.current = false;
    setSelectionPopup(null);
  }, []);

  const clearSelectionState = useCallback(() => {
    if (actionRef.current) return;
    savedPopupRef.current = false;
    window.getSelection()?.removeAllRanges();
    setSelectionPopup(null);
    setHighlightRects([]);
  }, []);

  useEffect(() => {
    setPageInput(String(page));
  }, [page]);

  useLayoutEffect(() => {
    const stage = stageRef.current, container = containerRef.current;
    const viewer = pdfViewerRef.current, bus = eventBusRef.current;
    if (layout !== "double" || status !== "ready" || showingOverview || !overviewDocument || !stage || !container || !viewer || !bus) return;
    const curl = installPdfPageCurl({ stage, container, viewer, pdf: overviewDocument.pdf, pageOne,
      canStart: () => !actionRef.current && !selectionPopup && !document.querySelector('dialog[open], [aria-modal="true"]'),
      onNavigate: (index) => viewer.scrollPageIntoView({ pageNumber: index }),
      subscribe: (event, callback) => { bus.on(event, callback); return () => bus.off(event, callback); },
    });
    curlRef.current = curl;
    return () => { curlRef.current = null; curl.dispose(); };
  }, [layout, status, showingOverview, overviewDocument, pageOne, selectionPopup]);

  useLayoutEffect(() => {
    const stage = stageRef.current, container = containerRef.current;
    if (!loupeEnabled || layout !== "double" || status !== "ready" || showingOverview || !stage || !container) return;
    return installPdfLoupe(stage, container);
  }, [loupeEnabled, layout, status, showingOverview, overviewDocument]);

  const turnPage = useCallback((direction: 1 | -1) => {
    const viewer = pdfViewerRef.current;
    if (!viewer?.pagesCount) return;
    const targets = pageLayoutTargets(layoutRef.current, viewer.currentPageNumber, viewer.pagesCount, pageOneRef.current);
    const target = direction === 1 ? targets.next : targets.previous;
    if (target === undefined) return;
    containerRef.current?.focus({ preventScroll: true });
    if (layoutRef.current === "double" && !overviewOpenRef.current && curlRef.current?.turn(direction)) return;
    setOverviewOpen(false);
    viewer.scrollPageIntoView({ pageNumber: target });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let lease: PdfLease | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let pdfViewer: PDFViewerInstance | undefined;
    let findFrame: number | undefined;
    let linkService: InstanceType<typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs").PDFLinkService> | undefined;
    const viewerEl = viewerElRef.current;

    setStatus("loading");
    setOverviewOpen(false);
    setOverviewDocument(null);
    setScrubberOpen(false);
    setErrorMessage("");
    setSelectionPopup(null);
    setHighlightRects([]);
    pendingFocusFind.current = false;
    setNumPages(0);
    setPage(1);
    scaleModeRef.current = "fit";
    setScaleMode("fit");
    widestPageRef.current = 0;

    async function mount() {
      const container = containerRef.current;
      if (!container || !viewerEl) return;

      // Document/worker admission does not depend on the viewer UI module.
      // Attach rejection handlers to both promises immediately, including
      // when navigation cancels before either has finished.
      const { initialPage } = parsePdfViewerUrl(viewerUrl);
      lease = store.acquire({ source: documentSource ?? blob ?? viewerUrl, library, revision: documentRevision, blob });
      const [mod, doc] = await Promise.all([loadPdfViewerModule(), lease.pdf]);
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
        const target = Math.min(Math.max(1, requestedPage), viewer.pagesCount || 1);
        applyPageLayout(viewer, layoutRef.current, target, pageOneRef.current);
        measurePageWidths(viewer);
        applyFit(viewer, layoutRef.current);
        viewer.scrollPageIntoView({ pageNumber: target });
        pagesInitialized = true;
        pagesReadyRef.current = true;
        setPage(target);
        setScale(viewer.currentScale);
        setStatus("ready");
        onPageChangeRef.current?.(target, viewer.pagesCount || 0);
      });

      // PDF.js initially gives uninitialized page views a placeholder viewport.
      // Recheck when page sizes become available; never fetch/render extra pages.
      eventBus.on("pagesloaded", () => {
        if (cancelled) return;
        measurePageWidths(viewer);
        if (scaleModeRef.current === "fit" && layoutRef.current === "continuous") applyFit(viewer, "continuous");
      });
      let excerpt: { page: number; text: string; entered: boolean } | undefined;
      const clearExcerpt = () => {
        excerpt = undefined;
        container.querySelectorAll(".pdfjs-conversation-underlines").forEach(node => node.remove());
      };
      clearConversationExcerpt.current = clearExcerpt;
      const visiblePages = () => {
        if (overviewOpenRef.current) return [];
        const bounds = container.getBoundingClientRect();
        return Array.from(container.querySelectorAll<HTMLElement>(".page[data-page-number]")).flatMap(element => {
          if (!element.getClientRects().length || getComputedStyle(element).visibility === "hidden") return [];
          const rect = element.getBoundingClientRect();
          return Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left) > 1 &&
            Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top) > 1 ? [Number(element.dataset.pageNumber)] : [];
        }).filter(n => Number.isSafeInteger(n) && n > 0);
      };
      const updateExcerpt = () => {
        if (!excerpt) return;
        const element = viewer.getPageView(excerpt.page - 1)?.div;
        const bounds = container.getBoundingClientRect();
        const rect = element?.getBoundingClientRect();
        const visible = !overviewOpenRef.current && Boolean(element?.isConnected && rect &&
          Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left) > 1 &&
          Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top) > 1);
        if (!visible) { if (excerpt.entered) clearExcerpt(); return; }
        excerpt.entered = true;
        if (element && !element.querySelector(":scope > .pdfjs-conversation-underlines")) renderSavedQuoteUnderlines(element, [{ id: -1, page: excerpt.page, text: excerpt.text }], true);
      };
      eventBus.on("updateviewarea", updateExcerpt);
      eventBus.on("pagerendered", ({ pageNumber }: { pageNumber: number }) => {
        if (cancelled) return;
        const before = widestPageRef.current;
        admitPageWidth(viewer, pageNumber - 1);
        if (widestPageRef.current > before + 0.01 && scaleModeRef.current === "fit" && layoutRef.current === "continuous") applyFit(viewer, "continuous");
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
          if (!current || current.pageIdx !== selectedMatch.pageIdx || current.matchIdx !== selectedMatch.matchIdx) return;
          const pageElement: HTMLElement | undefined = viewer.getPageView(current.pageIdx)?.div;
          const highlights = pageElement?.querySelectorAll<HTMLElement>(".textLayer .highlight.selected");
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
        const match = findController.selected;
        if (!match || match.pageIdx < 0 || match.matchIdx < 0) { selectedMatch = undefined; return; }
        selectedMatch = { pageIdx: match.pageIdx, matchIdx: match.matchIdx };
        alignSelectedMatch();
      });
      eventBus.on("updatetextlayermatches", ({ pageIndex }: { pageIndex: number }) => {
        if (pageIndex === -1 || pageIndex === selectedMatch?.pageIdx) alignSelectedMatch();
      });
      eventBus.on("textlayerrendered", ({ pageNumber }: { pageNumber: number }) => {
        if (cancelled) return;
        const anchors = quoteAnchorsRef.current.get(pageNumber);
        const element = viewer.getPageView(pageNumber - 1)?.div;
        if (element && anchors?.length) renderSavedQuoteUnderlines(element, anchors);
        if (pageNumber - 1 === selectedMatch?.pageIdx) alignSelectedMatch();
        if (excerpt?.page === pageNumber) { element?.querySelector(":scope > .pdfjs-conversation-underlines")?.remove(); updateExcerpt(); }
      });

      resizeObserver = new ResizeObserver(() => {
        if (!cancelled && scaleModeRef.current === "fit" && pdfViewerRef.current?.pdfDocument) {
          applyFit(pdfViewerRef.current, layoutRef.current);
        }
      });
      resizeObserver.observe(container);

      setOverviewDocument({ pdf: doc, generation: ++documentGeneration.current });
      setNumPages(doc.numPages);
      links.setDocument(doc, null);
      viewer.setDocument(doc);

      onRegisterBandCaptureRef.current?.({
        turnPage,
        visiblePages,
        clearExcerpt,
        highlightExcerpt: (page, text) => {
          clearExcerpt();
          excerpt = { page, text, entered: false };
          setOverviewOpen(false);
          if (!Number.isSafeInteger(page) || page < 1 || page > doc.numPages) { clearExcerpt(); return; }
          if (pagesInitialized) viewer.scrollPageIntoView({ pageNumber: page });
          else requestedPage = page;
          requestAnimationFrame(() => { if (!cancelled) updateExcerpt(); });
        },
        thumbnail: async (page) => {
          const view = viewer.getPageView(page - 1);
          const pageElement: HTMLElement | undefined = view?.div;
          const original = pageElement?.querySelector<HTMLCanvasElement>(".canvasWrapper canvas");
          if (view?.renderingState !== 3 || !original?.width || !original.height) return;
          const canvas = document.createElement("canvas");
          const scale = 320 / Math.max(original.width, original.height);
          canvas.width = Math.max(1, Math.round(original.width * scale));
          canvas.height = Math.max(1, Math.round(original.height * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.fillStyle = "white"; ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
          const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .85));
          canvas.width = canvas.height = 0;
          return blob ? new File([blob], `pdf-page-${page}.jpg`, { type: blob.type }) : undefined;
        },
        focusReader: () => containerRef.current?.focus({ preventScroll: true }),
        captureViewportBand: (bandTop, bandBottom) => overviewOpenRef.current ? Promise.resolve(null) : extractTextInViewportBand(viewer, bandTop, bandBottom),
        goToPage: (nextPage) => {
          setOverviewOpen(false);
          if (!pagesInitialized) { requestedPage = nextPage; return; }
          if (!viewer.pagesCount) return;
          viewer.scrollPageIntoView({ pageNumber: Math.min(Math.max(1, nextPage), viewer.pagesCount) });
        },
      });
    }

    void mount().catch((cause) => {
      if (cancelled) return;
      lease?.release();
      lease = undefined;
      if (onFallbackToBuiltinRef.current) {
        onFallbackToBuiltinRef.current();
        return;
      }
      const message = cause instanceof Error ? cause.message : "Couldn’t load PDF in PDF.js.";
      setOverviewDocument(null);
      setOverviewOpen(false);
      setErrorMessage(message);
      setStatus("error");
    });

    return () => {
      cancelled = true;
      pagesReadyRef.current = false;
      pendingFocusFind.current = false;
      if (findFrame !== undefined) window.cancelAnimationFrame(findFrame);
      clearConversationExcerpt.current?.();
      clearConversationExcerpt.current = undefined;
      onRegisterBandCaptureRef.current?.(null);
      resizeObserver?.disconnect();
      pdfViewerRef.current = null;
      eventBusRef.current = null;
      pdfViewer?.setDocument(null as unknown as PDFDocumentProxy);
      viewerEl?.replaceChildren();
      linkService?.setDocument(null, null);
      lease?.release();
    };
  }, [blob, focusGuide, reloadToken, viewerUrl, documentSource, documentRevision, store, library, applyFit, measurePageWidths, admitPageWidth, turnPage]);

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
      const singleWord = !extension && isSingleWordSelection(quote);
      if (singleWord ? !onLookupWord : !onCaptureQuote && !onSaveQuote) {
        setSelectionPopup(null);
        return;
      }
      const { left, right, top, bottom } = snapshot.visibleBounds;
      const rawX = (left + right) / 2 - snapshot.stageRect.left;
      const halfPill = Math.min(42, snapshot.stageRect.width / 2);
      const x = Math.min(Math.max(rawX, halfPill), snapshot.stageRect.width - halfPill);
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
        placement, isSingleWord: singleWord, extension });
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
      if (onSavedQuoteAction && (!selection || selection.isCollapsed) && start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 6) {
        const pageElement = event.target instanceof Element ? event.target.closest<HTMLElement>(".page[data-page-number]") : null;
        const page = Number(pageElement?.dataset.pageNumber);
        const overlay = pageElement?.querySelector<HTMLElement>(".pdfjs-saved-quote-underlines");
        const stage = stageRef.current;
        if (overlay && stage) {
          const height = overlay.getBoundingClientRect().height;
          const hits = Array.from(overlay.querySelectorAll<HTMLElement>("[data-quote-id]")).flatMap(mark => {
            const rect = mark.getBoundingClientRect();
            const lineHeight = Number(mark.dataset.hitHeight) * height / 100;
            return event.clientX >= rect.left - 2 && event.clientX <= rect.right + 2 && event.clientY >= rect.bottom - lineHeight - 2 && event.clientY <= rect.bottom + 5 ? [{ id: Number(mark.dataset.quoteId), rect }] : [];
          });
          const ids = new Set(hits.map(hit => hit.id));
          const hit = ids.size === 1 ? hits[0] : undefined;
          const anchor = hit && quoteAnchorsRef.current.get(page)?.find(item => item.id === hit.id);
          if (hit && anchor) {
            const bounds = stage.getBoundingClientRect();
            const frame = stage.closest<HTMLElement>(".detail-pdf-frame-wrapper")?.getBoundingClientRect() ?? bounds;
            const inset = Math.min(56, bounds.width / 2);
            const x = Math.min(Math.max(event.clientX, bounds.left + inset), bounds.right - inset);
            const placement = event.clientY - bounds.top >= 48 ? "above" : "below";
            const y = placement === "above" ? Math.max(bounds.top + 40, event.clientY - 12) : Math.min(bounds.bottom - 40, hit.rect.bottom + 8);
            savedPopupRef.current = true;
            setHighlightRects([]);
            setSelectionPopup({ quote: anchor.text, pageNumber: page, savedId: anchor.id, isSingleWord: false, placement, x: x - frame.left, y: y - frame.top });
            return;
          }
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
  }, [clearSelectionPopup, onCaptureQuote, onLookupWord, onSaveQuote, onSavedQuoteAction]);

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

  useEffect(() => {
    function onSpace(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.shiftKey ||
          (event.code !== "Space" && event.key !== " ") || status !== "ready" || showingOverview ||
          selectionPopup || actionRef.current) return;
      const viewer = pdfViewerRef.current;
      const container = containerRef.current;
      const root = rootRef.current;
      if (!viewer || !container || !root || !viewer.pagesCount) return;
      const target = event.target;
      // Preserve native activation of focused controls and text editing, and
      // never turn pages from another pane or from a modal dialog.
      if (!(target instanceof Element) || target.closest("input, textarea, select, button, a[href], [contenteditable]:not([contenteditable=false]), [role=button], [role=textbox], [role=slider], [role=dialog], dialog") ||
          (target !== document.body && target !== document.documentElement && !root.contains(target)) ||
          document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) return;
      const direction = event.altKey ? -1 : 1;
      event.preventDefault();
      if (layout !== "continuous") {
        turnPage(direction);
        return;
      }
      const viewport = container.getBoundingClientRect();
      const strip = focusGuide?.getBandRect();
      const band = strip && strip.height > 0
        ? { top: Math.max(viewport.top, strip.top), bottom: Math.min(viewport.bottom, strip.bottom) }
        : { top: viewport.top, bottom: viewport.top + container.clientHeight };
      if (band.bottom <= band.top) return;
      // PDF.js's current page is viewport-based, not strip-based. Locate the
      // page under the strip midpoint using the ordered page geometry.
      const middle = (band.top + band.bottom) / 2;
      const bounds = (index: number) => {
        const div = viewer.getPageView(index)?.div;
        if (!div) return undefined;
        const rect = div.getBoundingClientRect();
        // Page borders are transparent gutters, not reading content.
        const border = div.clientTop;
        return { top: rect.top + border, bottom: rect.top + border + div.clientHeight };
      };
      let low = 0, high = viewer.pagesCount - 1;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        const rect = bounds(mid);
        if (!rect) return;
        if (rect.bottom < middle) low = mid + 1; else high = mid;
      }
      let index = low;
      let current = bounds(index);
      if (!current) return;
      if (direction === -1 && middle < current.top && index > 0) {
        index--; current = bounds(index);
        if (!current) return;
      }
      const adjacentIndex = index + direction;
      const adjacent = adjacentIndex >= 0 && adjacentIndex < viewer.pagesCount ? bounds(adjacentIndex) : undefined;
      const delta = continuousReadingDelta(band, current, adjacent, direction);
      container.scrollTop = Math.max(0, Math.min(container.scrollHeight - container.clientHeight, container.scrollTop + delta));
    }
    window.addEventListener("keydown", onSpace);
    return () => window.removeEventListener("keydown", onSpace);
  }, [status, showingOverview, selectionPopup, layout, pageOne, focusGuide, turnPage]);

  function handleRootKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      event.stopPropagation();
      setOverviewOpen(false);
      setFindOpen(true);
      window.requestAnimationFrame(() => findInputRef.current?.focus());
      return;
    }
    if (event.key === "Escape") {
      if (showingOverview) {
        event.preventDefault();
        event.stopPropagation();
        setOverviewOpen(false);
        return;
      }
      if (selectionPopup || highlightRects.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        clearSelectionState();
        return;
      }
      if (showScrubber && (event.target === scrubberTriggerRef.current || (event.target instanceof Element && event.target.closest(".pdfjs-viewer__scrubber-strip")))) {
        event.preventDefault();
        event.stopPropagation();
        setScrubberOpen(false);
        scrubberTriggerRef.current?.focus({ preventScroll: true });
        return;
      }
      if (findOpen) {
        event.preventDefault();
        event.stopPropagation();
        closeFind();
      } else if (showScrubber) {
        event.preventDefault();
        event.stopPropagation();
        setScrubberOpen(false);
        scrubberTriggerRef.current?.focus({ preventScroll: true });
      }
    }
  }

  function goToPage(nextPage: number) {
    const viewer = pdfViewerRef.current;
    if (!viewer || numPages <= 0) return;
    const clamped = Math.min(Math.max(1, Math.trunc(nextPage)), numPages);
    setOverviewOpen(false);
    viewer.currentPageNumber = clamped;
    setPage(clamped);
  }

  function toggleOverview() {
    if (showingOverview) { setOverviewOpen(false); return; }
    if (status !== "ready" || !overviewDocument || actionRef.current) return;
    clearSelectionState();
    if (findOpen) closeFind();
    setScrubberOpen(false);
    setOverviewOpen(true);
  }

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

  async function runSelectionAction(action: Action) {
    if (!selectionPopup || actionRef.current) return;
    const popup = selectionPopup;
    const token = {};
    actionRef.current = token;
    setFeedback({ action, status: "pending" });
    let status: Feedback["status"] = "success";
    let message: string | undefined;
    try {
      if (popup.savedId !== undefined && (action === "ask" || action === "share" || action === "delete")) {
        if (!onSavedQuoteAction || await onSavedQuoteAction(action, popup.savedId) === false) throw new Error(action === "share" ? "Share not completed." : "Action could not be completed.");
      } else if (action === "ask") {
        if (!onCaptureQuote || await onCaptureQuote({ quote: popup.quote, pageNumber: popup.pageNumber }) === false) throw new Error("Couldn’t attach selection.");
      } else if (action === "save") {
        const extension = popup.extension;
        if (extension && "error" in extension) throw new Error(extension.error);
        if (!onSaveQuote) throw new Error("Quote saving is unavailable.");
        await onSaveQuote({ quote: extension?.quote ?? popup.quote, pageNumber: popup.pageNumber, quoteId: extension?.quoteId });
      } else if (action === "lookup") {
        if (!onLookupWord) throw new Error("Dictionary is unavailable.");
        onLookupWord(popup.quote);
      }
    } catch (error) {
      status = "failure";
      message = error instanceof Error ? error.message : "Action failed.";
    }
    if (actionRef.current !== token) return;
    setFeedback({ action, status, message });
    feedbackTimer.current = window.setTimeout(() => {
      if (actionRef.current !== token) return;
      actionRef.current = null;
      setFeedback(null);
      clearSelectionState();
    }, status === "success" ? 900 : 2300);
  }

  const selectionActions: { action: Action; icon: AppIconName; label: string }[] = selectionPopup?.savedId !== undefined
    ? [{ action: "ask", icon: "conversation-filled", label: "Ask" }, { action: "share", icon: "share", label: "Share" }, { action: "delete", icon: "trash", label: "Delete" }]
    : selectionPopup?.isSingleWord
      ? onLookupWord ? [{ action: "lookup", icon: "dictionary", label: "Lookup" }] : []
      : [...(onCaptureQuote ? [{ action: "ask", icon: "conversation-filled", label: "Ask" } as const] : []), ...(onSaveQuote ? [{ action: "save", icon: "quotation", label: selectionPopup?.extension ? "Update quote" : "Quote" } as const] : [])];

  const selectionHost = stageRef.current?.closest<HTMLElement>(".detail-pdf-frame-wrapper") ?? stageRef.current;
  return (
    <div ref={rootRef} className="pdfjs-viewer" data-page-layout={layout} data-scale-mode={scaleMode} data-overview={showingOverview || undefined} onKeyDown={handleRootKeyDown}>
      <PdfJsToolbar
        layout={layout} pageOne={pageOne}
        pageBookmark={pageBookmark}
        overviewOpen={showingOverview} onToggleOverview={toggleOverview}
        toolbarRef={toolbarRef} ready={status === "ready"} page={page} pageInput={pageInput} numPages={numPages} scale={scale} findOpen={findOpen}
        scrubberOpen={showScrubber} scrubberId={scrubberId} scrubberTriggerRef={scrubberTriggerRef} bookmarkPages={activeBookmarks}
        onToggleScrubber={() => setScrubberOpen(open => !open)}
        onGoToPage={goToPage} onPageInputChange={setPageInput} onZoom={adjustZoom} onFitWidth={fitWidth}
        onToggleFind={() => {
          if (findOpen) closeFind();
          else {
            setOverviewOpen(false);
            setFindOpen(true);
            window.requestAnimationFrame(() => findInputRef.current?.focus());
          }
        }}
      />
      {(showScrubber || findOpen) && <div className="pdfjs-viewer__header-strip" data-shared={showScrubber && findOpen || undefined}>
        {showScrubber && <PdfPageScrubber id={scrubberId} page={page} numPages={numPages} bookmarkPages={activeBookmarks} onGoToPage={goToPage} />}
        {findOpen && <PdfJsFindBar
          findInputRef={findInputRef} findQuery={findQuery} findCount={findCount}
          onQueryChange={(next) => { setFindQuery(next); dispatchFind(next); }}
          onFindAgain={(previous) => dispatchFind(findQuery, previous, true)} onClose={closeFind}
        />}
      </div>}

      <div ref={stageRef} className="pdfjs-viewer__stage">
        <div ref={containerRef} className="pdfjs-viewer__container" tabIndex={-1} inert={showingOverview} aria-hidden={showingOverview || undefined}>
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

        {overviewDocument && <PdfPageOverview key={overviewDocument.generation} pdf={overviewDocument.pdf}
          active={showingOverview} page={page} pageOne={pageOne} onSetPageOne={onSetPageOne} onSelect={goToPage} />}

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

        {!showingOverview && selectionPopup && selectionHost && createPortal(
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
            {selectionActions.map(({ action, icon, label }) => (
              <button key={action} type="button" className={`pdfjs-viewer__pill-btn${feedback?.action === action ? " pdfjs-viewer__pill-btn--feedback" : ""}`}
                data-action={action} disabled={Boolean(feedback)} onClick={() => void runSelectionAction(action)}
                aria-label={feedback?.action === action ? `${label}: ${feedback.message ?? feedback.status}` : label} title={feedback?.action === action ? feedback.message ?? label : label}>
                {feedback?.action === action && feedback.status === "pending" ? <span className="plato-btn__activity" style={{ width: 16, height: 16 }} aria-hidden="true" />
                  : feedback?.action === action ? <span className={`pdfjs-viewer__action-result pdfjs-viewer__action-result--${feedback.status}`}><AppIcon name={feedback.status === "success" ? "check" : "close"} size={13} /></span>
                  : <AppIcon name={icon} size={16} />}
              </button>
            ))}
            {feedback && <span role="status" className={feedback.message ? "pdfjs-viewer__action-error" : "pdfjs-viewer__action-status"}>{feedback.message ?? (feedback.status === "pending" ? "Working…" : "Done")}</span>}
          </div>, selectionHost
        )}
      </div>
    </div>
  );
}
