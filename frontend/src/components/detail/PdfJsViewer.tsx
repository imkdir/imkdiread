import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFViewer as PDFViewerInstance } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import {
  applyPageLayout,
  clampDoublePageSidebarWidth,
  computeMergedSelectionRects,
  continuousReadingDelta,
  createPdfExcerptSession,
  doublePagePanelClearance,
  installPdfFindSession,
  MAX_DOUBLE_PAGE_SIDEBAR_WIDTH,
  MIN_DOUBLE_PAGE_SIDEBAR_WIDTH,
  pageLayoutTargets,
  PdfJsFindBar,
  PdfJsToolbar,
  PdfLoadingSkeleton,
  PdfPageOverview,
  PdfPageScrubber,
  PdfSelectionActionOverlay,
  PdfSelectionHighlights,
  renderSavedHighlightUnderlines,
  setSavedHighlightSelection,
  renderSavedQuoteUnderlines,
  usePdfReadingTools,
  usePdfSelectionInteraction,
  usePdfViewport,
  type Action,
  type Feedback,
  type HighlightRect,
  type PdfViewerProps,
  type SavedQuoteAnchor,
  type SavedHighlightAnchor,
  type SelectionAction,
  type SelectionPopup,
} from "../../ui/pdf";
import { DEFAULT_PDF_HIGHLIGHT_COLOR, PDF_HIGHLIGHT_COLOR_PRESETS } from "../../services/appearance";
import { closeOverlappingBookmark } from "../../ui/panel";
import type { PdfHighlightAppearance } from "../../domain/pdf";
import {
  extractTextInViewportBand,
  loadPdfViewerModule,
  parsePdfViewerUrl,
} from "../../services/pdfJsRuntime";
import { FocusViewerContext } from "./FocusGuide";
import { usePdfDocumentStore, usePersonalLibraryInstance } from "../PersonalLibraryContext";
import type { PdfLease, PdfSource } from "../../services/pdfDocumentStore";
import { withPdfPageRaster } from "../../services/pdfPageRaster";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import "./PdfJsViewer.css";

const DOUBLE_PAGE_SIDEBAR_WIDTH_KEY = "plato.double-page-sidebar-width";

export default function PdfJsViewer({
  layout = "continuous", loupeEnabled = false,
  pageOne, onSetPageOne,
  viewerUrl,
  blob,
  savedQuoteAnchors,
  savedHighlightAnchors,
  highlightColor = DEFAULT_PDF_HIGHLIGHT_COLOR,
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
  sidebarSlot, renderBookLeaves,
  documentSource,
  documentRevision,
  onRegisterBandCapture,
  onFallbackToBuiltin,
}: Omit<PdfViewerProps<PdfSource>, "engine">) {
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

  const pdfViewerRef = useRef<PDFViewerInstance | null>(null);
  const eventBusRef = useRef<InstanceType<typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs").EventBus> | null>(null);
  const clearConversationExcerpt = useRef<(() => void) | undefined>(undefined);
  const quoteAnchorsRef = useRef(new Map<number, SavedQuoteAnchor[]>());
  const highlightAnchorsRef = useRef(new Map<number, SavedHighlightAnchor[]>());
  const activeSavedHighlightRef = useRef<{ page: number; id: number } | null>(null);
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
  useLayoutEffect(() => {
    const byPage = new Map<number, SavedHighlightAnchor[]>();
    for (const anchor of savedHighlightAnchors ?? []) {
      const entries = byPage.get(anchor.page) ?? [];
      entries.push(anchor);
      byPage.set(anchor.page, entries);
    }
    const previous = highlightAnchorsRef.current;
    highlightAnchorsRef.current = byPage;
    const viewer = pdfViewerRef.current;
    if (!viewer) return;
    for (const page of new Set([...previous.keys(), ...byPage.keys()])) {
      const element = viewer.getPageView(page - 1)?.div;
      if (element) renderSavedHighlightUnderlines(element, byPage.get(page) ?? [],
        activeSavedHighlightRef.current?.page === page ? activeSavedHighlightRef.current.id : undefined);
    }
  }, [savedHighlightAnchors]);
  const { scaleMode, scaleModeRef, setScaleMode, widestPageRef, admitPageWidth, measurePageWidths,
    applyFit, layoutRef, pageOneRef, pagesReadyRef, adjustZoom, fitWidth } = usePdfViewport({
    layout, pageOne, containerRef, pdfViewerRef,
  });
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
  const selectedHighlightId = selectionPopup?.highlightId;
  const selectedHighlightPage = selectionPopup?.pageNumber;
  useLayoutEffect(() => {
    const previous = activeSavedHighlightRef.current;
    const next = selectedHighlightId !== undefined && selectedHighlightPage != null
      ? { page: selectedHighlightPage, id: selectedHighlightId } : null;
    activeSavedHighlightRef.current = next;
    const viewer = pdfViewerRef.current;
    if (previous) {
      const element = viewer?.getPageView(previous.page - 1)?.div;
      if (element) setSavedHighlightSelection(element);
    }
    if (next) {
      const element = viewer?.getPageView(next.page - 1)?.div;
      if (element) setSavedHighlightSelection(element, next.id);
    }
  }, [selectedHighlightId, selectedHighlightPage]);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const actionRef = useRef<object | null>(null);
  const feedbackTimer = useRef<number | undefined>(undefined);
  const savedPopupRef = useRef(false);
  const [doublePageClearance, setDoublePageClearance] = useState(0);
  const releasedPanelRef = useRef<string | undefined>(undefined);
  const previousClearanceRef = useRef<number | null>(null);
  const clearanceAnimationRef = useRef<Animation | null>(null);
  const clearanceFitSizeRef = useRef<string | null>(null);
  const sidebarHeaderRef = useRef<HTMLDivElement>(null);
  const sidebarBodyRef = useRef<HTMLElement>(null);
  const sidebarMountRef = useRef(sidebarSlot?.onMountSlots);
  const sidebarCloseEndRef = useRef(sidebarSlot?.onCloseAnimationEnd);
  sidebarMountRef.current = sidebarSlot?.onMountSlots;
  sidebarCloseEndRef.current = sidebarSlot?.onCloseAnimationEnd;
  const hasSidebarSlot = layout === "double" && Boolean(sidebarSlot);
  const sidebarFlightRef = useRef<{ animations: Animation[]; frame: number } | null>(null);
  const sidebarResizeCleanupRef = useRef<(() => void) | null>(null);
  const sidebarResizingRef = useRef(false);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    try {
      const raw = window.localStorage.getItem(DOUBLE_PAGE_SIDEBAR_WIDTH_KEY);
      if (raw !== null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= MIN_DOUBLE_PAGE_SIDEBAR_WIDTH && parsed <= MAX_DOUBLE_PAGE_SIDEBAR_WIDTH) {
          root.style.setProperty("--pdf-sidebar-user-width", `${Math.round(parsed)}px`);
        }
      }
    } catch { /* Ignore storage access errors */ }
  }, []);

  useEffect(() => () => { sidebarResizeCleanupRef.current?.(); }, []);

  const syncSidebarFitAndCurl = useCallback(() => {
    const container = containerRef.current;
    if (container && scaleModeRef.current === "fit" && pdfViewerRef.current?.pdfDocument) {
      applyFit(pdfViewerRef.current, "double");
      container.scrollLeft = Math.max(0, (container.scrollWidth - container.clientWidth) / 2);
      container.scrollTop = Math.max(0, (container.scrollHeight - container.clientHeight) / 2);
    }
    curlRef.current?.remeasure();
  }, [applyFit, scaleModeRef]);

  const handleSidebarResizeReset = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    root.style.removeProperty("--pdf-sidebar-user-width");
    try {
      window.localStorage.removeItem(DOUBLE_PAGE_SIDEBAR_WIDTH_KEY);
    } catch { /* Ignore storage access errors */ }
    syncSidebarFitAndCurl();
  }, [syncSidebarFitAndCurl]);

  const handleSidebarResizeKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const root = rootRef.current;
    const sidebarBody = sidebarBodyRef.current;
    if (!root || !sidebarBody) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 64 : 24;
    const delta = event.key === "ArrowLeft" ? step : -step;
    const rootWidth = root.getBoundingClientRect().width;
    const currentWidth = sidebarBody.getBoundingClientRect().width;
    const nextWidth = clampDoublePageSidebarWidth(rootWidth, currentWidth + delta);
    if (nextWidth <= 0) return;
    root.style.setProperty("--pdf-sidebar-user-width", `${nextWidth}px`);
    try {
      window.localStorage.setItem(DOUBLE_PAGE_SIDEBAR_WIDTH_KEY, String(nextWidth));
    } catch { /* Ignore storage access errors */ }
    syncSidebarFitAndCurl();
  }, [syncSidebarFitAndCurl]);

  const handleSidebarResizeStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !hasSidebarSlot) return;
    const root = rootRef.current;
    const sidebarBody = sidebarBodyRef.current;
    if (!root || !sidebarBody) return;
    event.preventDefault();
    event.stopPropagation();

    sidebarResizeCleanupRef.current?.();

    const target = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startWidth = sidebarBody.getBoundingClientRect().width;
    const rootWidth = root.getBoundingClientRect().width;
    let latestWidth = Math.round(startWidth);
    const container = containerRef.current;
    const spread = container?.querySelector<HTMLElement>(".pdfViewer > .spread") ?? null;
    const usePreviewScale = Boolean(
      container &&
      spread &&
      pagesReadyRef.current &&
      scaleModeRef.current === "fit" &&
      spread.offsetWidth > 0 &&
      spread.offsetHeight > 0,
    );
    const baseSpreadW = spread?.offsetWidth ?? 0;
    const baseSpreadH = spread?.offsetHeight ?? 0;
    const baseScale = pdfViewerRef.current?.currentScale ?? 1;

    if (!actionRef.current) {
      savedPopupRef.current = false;
      setSelectionPopup(null);
    }

    try { target.setPointerCapture(pointerId); } catch { /* Ignore */ }
    sidebarResizingRef.current = true;
    root.dataset.sidebarResizing = "true";

    const updatePreview = () => {
      if (!usePreviewScale || !container || !spread) return;
      const widthRatio = Math.max(0.05, (container.clientWidth - 40) / baseSpreadW);
      const heightRatio = Math.max(0.05, (container.clientHeight - 5) / baseSpreadH);
      const previewRatio = Math.min(widthRatio, heightRatio);
      spread.style.transformOrigin = "center center";
      spread.style.transform = `scale(${previewRatio})`;
      container.scrollLeft = Math.max(0, (container.scrollWidth - container.clientWidth) / 2);
      container.scrollTop = Math.max(0, (container.scrollHeight - container.clientHeight) / 2);
      setScale(baseScale * previewRatio);
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const next = clampDoublePageSidebarWidth(rootWidth, startWidth + (startX - moveEvent.clientX));
      if (next <= 0 || next === latestWidth) return;
      latestWidth = next;
      root.style.setProperty("--pdf-sidebar-user-width", `${next}px`);
      updatePreview();
    };

    const finish = (endEvent?: PointerEvent) => {
      if (endEvent && endEvent.pointerId !== pointerId) return;
      cleanup();
      try {
        window.localStorage.setItem(DOUBLE_PAGE_SIDEBAR_WIDTH_KEY, String(latestWidth));
      } catch { /* Ignore storage access errors */ }
      syncSidebarFitAndCurl();
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      try {
        if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      } catch { /* Ignore */ }
      if (spread) {
        spread.style.removeProperty("transform");
        spread.style.removeProperty("transform-origin");
      }
      sidebarResizingRef.current = false;
      delete root.dataset.sidebarResizing;
      if (sidebarResizeCleanupRef.current === cleanup) {
        sidebarResizeCleanupRef.current = null;
      }
    };

    sidebarResizeCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }, [hasSidebarSlot, scaleModeRef, pagesReadyRef, syncSidebarFitAndCurl]);

  useLayoutEffect(() => {
    const headerEl = sidebarHeaderRef.current;
    const bodyEl = sidebarBodyRef.current;
    if (!hasSidebarSlot || !headerEl || !bodyEl) {
      sidebarMountRef.current?.(null);
      return;
    }
    // Sidebar content is portaled into these DOM hosts. Native capture sees
    // clicks even when React propagation follows the panel's original owner.
    const dismissOverlay = (event: MouseEvent) => {
      const target = event.target;
      if (event.defaultPrevented || !(target instanceof Element) ||
          target.closest(".plato-slide-panel, .plato-bookmark, dialog, [role=dialog]")) return;
      closeOverlappingBookmark();
    };
    headerEl.addEventListener("click", dismissOverlay, true);
    bodyEl.addEventListener("click", dismissOverlay, true);
    sidebarMountRef.current?.({ headerEl, bodyEl });
    return () => {
      headerEl.removeEventListener("click", dismissOverlay, true);
      bodyEl.removeEventListener("click", dismissOverlay, true);
      sidebarMountRef.current?.(null);
    };
  }, [hasSidebarSlot]);

  const activeSidebarKind = hasSidebarSlot ? sidebarSlot?.activeKind ?? null : null;
  const closingSidebarKind = hasSidebarSlot ? sidebarSlot?.closingKind ?? null : null;

  useLayoutEffect(() => {
    const root = rootRef.current, container = containerRef.current, stage = stageRef.current;
    if (!root || !container || !stage) return;
    const stop = () => {
      const flight = sidebarFlightRef.current;
      sidebarFlightRef.current = null;
      if (flight) {
        cancelAnimationFrame(flight.frame);
        for (const animation of flight.animations) animation.cancel();
      }
      delete root.dataset.sidebarAnimating;
    };

    if (!hasSidebarSlot) {
      stop();
      delete root.dataset.sidebarState;
      root.style.removeProperty("--pdf-sidebar-closing-width");
      return;
    }

    const sidebarHeader = sidebarHeaderRef.current, sidebarBody = sidebarBodyRef.current;
    const toolbar = toolbarRef.current;
    const trailingGroup = toolbar?.querySelector<HTMLElement>(".pdfjs-viewer__toolbar-group:last-child") ?? null;
    const overviewToggle = toolbar?.querySelector<HTMLElement>(".pdfjs-viewer__overview-toggle") ?? null;
    const currentSpread = () => container.querySelector<HTMLElement>(".pdfViewer > .spread") ?? viewerElRef.current;
    const beforeSpread = currentSpread()?.getBoundingClientRect();
    const beforeHeader = sidebarHeader?.getBoundingClientRect();
    const beforeBody = sidebarBody?.getBoundingClientRect();
    const beforeTrailing = trailingGroup?.getBoundingClientRect();
    const beforeOverview = overviewToggle?.getBoundingClientRect();
    const beforeWidth = beforeBody?.width ?? 0;
    // Read the painted edge before canceling a flight so a rapid toggle
    // reverses from the current position rather than snapping to its endpoint.
    const beforeEdge = beforeWidth > 0 && beforeBody ? Math.min(root.getBoundingClientRect().right, beforeBody.left)
      : stage.getBoundingClientRect().right;
    const previousState = root.dataset.sidebarState;
    stop();

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isClosing = !activeSidebarKind && Boolean(closingSidebarKind) && beforeWidth > 0 && !reduced;
    const nextState = activeSidebarKind ? "open" : isClosing ? "closing" : "closed";
    root.dataset.sidebarState = nextState;
    if (isClosing) root.style.setProperty("--pdf-sidebar-closing-width", `${beforeWidth}px`);
    else root.style.removeProperty("--pdf-sidebar-closing-width");

    const afterEdge = stage.getBoundingClientRect().right;
    const edgeChanged = Math.abs(beforeEdge - afterEdge) > .5;
    const layoutChanged = (previousState === "open") !== (nextState === "open");
    const viewer = pdfViewerRef.current;
    const fit = pagesReadyRef.current && scaleModeRef.current === "fit" && viewer?.pdfDocument;
    if (layoutChanged && !actionRef.current) {
      savedPopupRef.current = false;
      setSelectionPopup(null);
    }
    if (layoutChanged && viewer && fit) {
      applyFit(viewer, "double");
      container.scrollLeft = Math.max(0, (container.scrollWidth - container.clientWidth) / 2);
      container.scrollTop = Math.max(0, (container.scrollHeight - container.clientHeight) / 2);
      clearanceFitSizeRef.current = `${container.clientWidth}:${container.clientHeight}`;
    }

    const syncLeaves = () => stage.dispatchEvent(new Event("pdfviewportchange"));
    const finishClose = () => {
      root.dataset.sidebarState = "closed";
      root.style.removeProperty("--pdf-sidebar-closing-width");
      sidebarCloseEndRef.current?.();
    };
    if (reduced || !edgeChanged) {
      if (!activeSidebarKind && closingSidebarKind) finishClose();
      syncLeaves();
      curlRef.current?.remeasure();
      return;
    }

    const rootStyle = getComputedStyle(document.documentElement);
    const duration = isClosing
      ? (parseFloat(rootStyle.getPropertyValue("--panel-close-duration")) || 420)
      : (parseFloat(rootStyle.getPropertyValue("--panel-rail-slide-duration")) || 320);
    const easing = isClosing ? "cubic-bezier(0.4, 0, 0.2, 1)" : "cubic-bezier(0.22, 1, 0.36, 1)";
    const animations: Animation[] = [];
    const animate = (element: HTMLElement, frames: Keyframe[]) => {
      const animation = element.animate(frames, { duration, easing, fill: "both" });
      animation.pause();
      animation.currentTime = 0;
      animations.push(animation);
    };
    const animateX = (element: HTMLElement | null, left: number | undefined, endOffset = 0) => {
      if (!element || left === undefined) return;
      const dx = left - element.getBoundingClientRect().left;
      if (Math.abs(dx - endOffset) > .5) {
        animate(element, [{ transform: `translateX(${dx}px)` }, { transform: `translateX(${endOffset}px)` }]);
      }
    };

    root.dataset.sidebarAnimating = "true";
    animateX(trailingGroup, beforeTrailing?.left);
    animateX(overviewToggle, beforeOverview?.left);
    const afterSpread = currentSpread();
    const to = afterSpread?.getBoundingClientRect();
    if (afterSpread && beforeSpread?.width && beforeSpread.height && to?.width && to.height) {
      const dx = beforeSpread.left + beforeSpread.width / 2 - (to.left + to.width / 2);
      const dy = beforeSpread.top + beforeSpread.height / 2 - (to.top + to.height / 2);
      const sx = beforeSpread.width / to.width, sy = beforeSpread.height / to.height;
      animate(afterSpread, [
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transform: "none" },
      ]);
    }

    animate(stage, [{ clipPath: `inset(0 ${afterEdge - beforeEdge}px 0 0)` }, { clipPath: "inset(0)" }]);
    if (activeSidebarKind || isClosing) {
      animateX(sidebarHeader, beforeWidth ? beforeHeader?.left : beforeEdge, isClosing ? beforeWidth : 0);
      animateX(sidebarBody, beforeWidth ? beforeBody?.left : beforeEdge, isClosing ? beforeWidth : 0);
    }

    const flight = { animations, frame: 0 };
    sidebarFlightRef.current = flight;
    let lastFrame = performance.now();
    let elapsed = 0;
    const draw = (now: number) => {
      if (sidebarFlightRef.current !== flight) return;
      // A delayed PDF paint should not skip most of the visible motion.
      elapsed = Math.min(duration, elapsed + Math.min(1000 / 30, Math.max(0, now - lastFrame)));
      lastFrame = now;
      // Keep the PDF, sidebar and viewport clip on one clock. The leaf's
      // layout uses those same painted page bounds before this frame appears.
      for (const animation of animations) animation.currentTime = elapsed;
      syncLeaves();
      if (elapsed < duration) {
        flight.frame = requestAnimationFrame(draw);
      } else {
        if (isClosing) finishClose();
        stop();
        syncLeaves();
        curlRef.current?.remeasure();
      }
    };
    syncLeaves();
    flight.frame = requestAnimationFrame(draw);
  }, [hasSidebarSlot, activeSidebarKind, closingSidebarKind, applyFit, scaleModeRef, pagesReadyRef]);

  // Retargets above measure the old painted pose. Only teardown cancels
  // without a replacement measurement.
  useLayoutEffect(() => () => {
    const flight = sidebarFlightRef.current;
    sidebarFlightRef.current = null;
    if (!flight) return;
    cancelAnimationFrame(flight.frame);
    for (const animation of flight.animations) animation.cancel();
  }, []);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || !panelRelease || layout !== "double") return;
    stage.dataset.bookLeafTransfer = "true";
    return () => { delete stage.dataset.bookLeafTransfer; };
  }, [panelRelease, layout]);

  // Lift-off is a geometry transaction, not a notification that a floating
  // panel eventually closed. Consume its original visual pose once.
  // The active-panel registry remains authoritative for ordinary opens/closes.
  useLayoutEffect(() => {
    const container = containerRef.current;
    const stage = stageRef.current;
    const viewerElement = viewerElRef.current;
    if (!container || !stage || !viewerElement) return;
    const newRelease = panelRelease && releasedPanelRef.current !== panelRelease.id ? panelRelease : undefined;
    if (newRelease) releasedPanelRef.current = newRelease.id;
    const effective = layout === "double" && rightPanelEdge != null && !newRelease
      ? doublePagePanelClearance(stage.getBoundingClientRect().width, Math.max(0, stage.getBoundingClientRect().right - rightPanelEdge))
      : 0;
    const previous = previousClearanceRef.current;
    previousClearanceRef.current = effective;
    // Resolve the spread containing the physical page being transferred into.
    // PDF.js may rebuild its children during fit; the first spread is not a
    // reliable identity for the currently displayed page.
    const physicalPage = newRelease?.page ?? pdfViewerRef.current?.currentPageNumber;
    const spread = () => container.querySelector<HTMLElement>(`.pdfViewer .page[data-page-number="${physicalPage}"]`)?.closest<HTMLElement>(".spread")
      ?? container.querySelector<HTMLElement>(".pdfViewer > .spread") ?? viewerElement;
    const beforeRect = newRelease?.spreadRect ?? spread().getBoundingClientRect();
    if (previous === effective && !newRelease) return;

    const previousAnimation = clearanceAnimationRef.current;
    clearanceAnimationRef.current = null;
    previousAnimation?.cancel();
    delete container.dataset.clearanceAnimating;
    container.style.setProperty("--pdf-double-page-clearance", `${effective}px`);
    if (layout !== "double" || !pagesReadyRef.current || (previous === null && !newRelease)) return;

    if (!actionRef.current) {
      savedPopupRef.current = false;
      setSelectionPopup(null);
    }
    if (scaleModeRef.current === "fit" && pdfViewerRef.current?.pdfDocument) {
      applyFit(pdfViewerRef.current, "double");
      container.scrollLeft = Math.max(0, (container.scrollWidth - container.clientWidth) / 2);
      container.scrollTop = Math.max(0, (container.scrollHeight - container.clientHeight) / 2);
    }
    // The container observer must not fit a second time for this same resize.
    clearanceFitSizeRef.current = `${container.clientWidth}:${container.clientHeight}`;
    // PDF.js is allowed to rebuild its spread during fit. Measure the new
    // spread, but animate the persistent viewer host, not the replaced node.
    const afterRect = spread().getBoundingClientRect();
    const hostRect = viewerElement.getBoundingClientRect();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (beforeRect.width <= 0 || beforeRect.height <= 0 || afterRect.width <= 0 || afterRect.height <= 0 || reduced) return;
    const dx = (beforeRect.left + beforeRect.width / 2) - (afterRect.left + afterRect.width / 2);
    const dy = (beforeRect.top + beforeRect.height / 2) - (afterRect.top + afterRect.height / 2);
    const sx = beforeRect.width / afterRect.width;
    const sy = beforeRect.height / afterRect.height;
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5 && Math.abs(sx - 1) <= 0.005 && Math.abs(sy - 1) <= 0.005) return;
    const rootStyle = getComputedStyle(document.documentElement);
    const closingToZero = Boolean(newRelease) || (previous !== null && effective < previous && effective === 0);
    const duration = closingToZero
      ? (parseFloat(rootStyle.getPropertyValue("--panel-close-duration")) || 480)
      : (parseFloat(rootStyle.getPropertyValue("--panel-rail-slide-duration")) || 320);
    const easing = closingToZero ? "cubic-bezier(0.4, 0, 0.2, 1)" : "cubic-bezier(0.22, 1, 0.36, 1)";
    const origin = `${afterRect.left + afterRect.width / 2 - hostRect.left}px ${afterRect.top + afterRect.height / 2 - hostRect.top}px`;
    if (scaleModeRef.current === "fit") container.dataset.clearanceAnimating = "true";
    const animation = viewerElement.animate([
      { transformOrigin: origin, transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
      { transformOrigin: origin, transform: "none" },
    ], { duration, easing, fill: "both" });
    // Apply the captured pose in this layout transaction, including the
    // pending start frame. A delayed animation start must not paint the
    // already-refitted destination once and then jump back to the old pose.
    animation.currentTime = 0;
    clearanceAnimationRef.current = animation;
    const retire = () => {
      if (clearanceAnimationRef.current !== animation) return;
      clearanceAnimationRef.current = null;
      delete container.dataset.clearanceAnimating;
      curlRef.current?.remeasure();
    };
    animation.onfinish = () => { retire(); animation.cancel(); };
    animation.oncancel = retire;
  }, [layout, rightPanelEdge, panelRelease, doublePageClearance, applyFit, scaleModeRef, pagesReadyRef]);

  // Resize notifications retarget clearance from the current painted pose.
  // Keep the transfer transaction independent of the asynchronous panel registry.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || layout !== "double") return;
    const measure = () => {
      const rect = stage.getBoundingClientRect();
      const next = rightPanelEdge == null ? 0 : doublePagePanelClearance(rect.width, Math.max(0, rect.right - rightPanelEdge));
      setDoublePageClearance(previous => previous === next ? previous : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [layout, rightPanelEdge, panelRelease]);

  // Dependency changes retarget the current flight from its visual pose.
  // Only a real viewer teardown should cancel it before the next measurement.
  useLayoutEffect(() => {
    const container = containerRef.current;
    return () => {
      const animation = clearanceAnimationRef.current;
      clearanceAnimationRef.current = null;
      animation?.cancel();
      if (container) delete container.dataset.clearanceAnimating;
      previousClearanceRef.current = null;
      clearanceFitSizeRef.current = null;
      releasedPanelRef.current = undefined;
    };
  }, []);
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

  const curlRef = usePdfReadingTools({ stageRef, containerRef, pdfViewerRef, eventBusRef,
    layout, status, showingOverview, overviewDocument, pageOne, selectionPopup, actionRef, loupeEnabled });

  const turnPage = useCallback((direction: 1 | -1) => {
    const viewer = pdfViewerRef.current;
    if (!viewer?.pagesCount || stageRef.current?.dataset.bookLeafTransfer) return;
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
    let findSession: ReturnType<typeof installPdfFindSession> | undefined;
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
      const excerptSession = createPdfExcerptSession(viewer, container, overviewOpenRef);
      clearConversationExcerpt.current = excerptSession.clearExcerpt;
      eventBus.on("updateviewarea", excerptSession.updateExcerpt);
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

      findSession = installPdfFindSession({ eventBus, viewer, findController, container, pendingFocusFind,
        getBandRect: focusGuide ? () => focusGuide.getBandRect() : undefined,
        isCancelled: () => cancelled, setFindCount });
      eventBus.on("textlayerrendered", ({ pageNumber }: { pageNumber: number }) => {
        if (cancelled) return;
        const anchors = quoteAnchorsRef.current.get(pageNumber);
        const highlightAnchors = highlightAnchorsRef.current.get(pageNumber);
        const element = viewer.getPageView(pageNumber - 1)?.div;
        if (element && anchors?.length) renderSavedQuoteUnderlines(element, anchors);
        if (element && highlightAnchors?.length) renderSavedHighlightUnderlines(element, highlightAnchors,
          activeSavedHighlightRef.current?.page === pageNumber ? activeSavedHighlightRef.current.id : undefined);
        findSession?.textLayerRendered(pageNumber);
        excerptSession.textLayerRendered(pageNumber, element);
      });

      resizeObserver = new ResizeObserver(() => {
        const size = `${container.clientWidth}:${container.clientHeight}`;
        if (clearanceFitSizeRef.current === size) return;
        clearanceFitSizeRef.current = null;
        if (!cancelled && !sidebarResizingRef.current && scaleModeRef.current === "fit" && pdfViewerRef.current?.pdfDocument) {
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
        visiblePages: excerptSession.visiblePages,
        clearExcerpt: excerptSession.clearExcerpt,
        highlightExcerpt: (page, text) => {
          excerptSession.begin(page, text);
          setOverviewOpen(false);
          if (!Number.isSafeInteger(page) || page < 1 || page > doc.numPages) { excerptSession.clearExcerpt(); return; }
          if (pagesInitialized) viewer.scrollPageIntoView({ pageNumber: page });
          else requestedPage = page;
          requestAnimationFrame(() => { if (!cancelled) excerptSession.updateExcerpt(); });
        },
        thumbnail: excerptSession.thumbnail,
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
      findSession?.dispose();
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

  usePdfSelectionInteraction({ containerRef, stageRef, pdfViewerRef, quoteAnchorsRef, highlightAnchorsRef,
    actionRef, savedPopupRef, layoutRef, scaleModeRef, setHighlightRects, setSelectionPopup,
    clearSelectionPopup, onCaptureQuote, onLookupWord, onSaveQuote, onSavedQuoteAction, onHighlight, onUpdateHighlight, onDeleteHighlight });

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

  async function runSelectionAction(action: Action) {
    if (!selectionPopup || actionRef.current) return;
    const popup = selectionPopup;
    if (action === "highlight" || action === "back") {
      // Keep the same selection/mark identity while switching menu levels.
      savedPopupRef.current = true;
      setSelectionPopup({ ...popup, highlightPalette: action === "highlight" });
      return;
    }
    const token = {};
    actionRef.current = token;
    setFeedback({ action, status: "pending" });
    let status: Feedback["status"] = "success";
    let message: string | undefined;
    try {
      if (action === "underline" || action.startsWith("marker:")) {
        const preset = PDF_HIGHLIGHT_COLOR_PRESETS.find(item => action === `marker:${item.id}`);
        if (action !== "underline" && !preset) throw new Error("Invalid highlight color.");
        const appearance: PdfHighlightAppearance = action === "underline"
          ? { style: "underline", color: null }
          : { style: "marker", color: preset!.hex };
        if (popup.highlightId !== undefined) {
          const current = popup.highlightAppearance;
          const isSame = current?.style === appearance.style &&
            (appearance.style === "underline" || current.color === appearance.color);
          if (isSame) {
            if (!onDeleteHighlight || await onDeleteHighlight(popup.highlightId) === false) throw new Error("Couldn’t remove highlight.");
          } else {
            if (!onUpdateHighlight) throw new Error("Highlight editing is unavailable.");
            await onUpdateHighlight(popup.highlightId, appearance);
          }
        } else {
          if (!onHighlight || !popup.pageNumber) throw new Error("Highlighting is unavailable.");
          await onHighlight({ quote: popup.quote, pageNumber: popup.pageNumber }, appearance);
        }
      } else if (popup.savedId !== undefined && (action === "ask" || action === "share" || action === "delete")) {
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

  const activeAppearance = selectionPopup?.highlightAppearance;
  const selectionActions: SelectionAction[] = selectionPopup?.highlightPalette
    ? [
        { action: "back", icon: "chevron-backward", label: "Back" },
        ...PDF_HIGHLIGHT_COLOR_PRESETS.map((preset): SelectionAction => {
          const selected = activeAppearance?.style === "marker" && activeAppearance.color === preset.hex;
          return { action: `marker:${preset.id}`, icon: "highlighter", color: preset.hex,
            selected, label: selected ? `Remove ${preset.label.toLowerCase()} highlight` : `${preset.label} highlight` };
        }),
        { action: "underline", icon: activeAppearance?.style === "underline" ? "trash" : "underline", color: highlightColor, selected: activeAppearance?.style === "underline",
          label: activeAppearance?.style === "underline" ? "Remove underline" : "Underline" },
      ]
    : selectionPopup?.savedId !== undefined
    ? [{ action: "ask", icon: "conversation-filled", label: "Ask" }, { action: "share", icon: "share", label: "Share" }, { action: "delete", icon: "trash", label: "Delete" }]
    : [
        ...(onCaptureQuote ? [{ action: "ask", icon: "conversation-filled", label: "Ask" } as const] : []),
        ...(onSaveQuote ? [{ action: "save", icon: "quotation", label: selectionPopup?.extension ? "Update quote" : "Quote" } as const] : []),
        ...(onLookupWord ? [{ action: "lookup", icon: "dictionary", label: "Lookup" } as const] : []),
        ...((selectionPopup?.highlightId !== undefined ? onUpdateHighlight || onDeleteHighlight : onHighlight)
          ? [{ action: "highlight", icon: "highlighter", label: "Highlight" } as const] : []),
      ];

  const selectionHost = stageRef.current?.closest<HTMLElement>(".detail-pdf-frame-wrapper") ?? stageRef.current;
  const popupBounds = selectionPopup ? containerRef.current?.getBoundingClientRect() : undefined;
  const frameBounds = popupBounds && selectionHost?.getBoundingClientRect();
  // 32px buttons, 2px gaps, 3px padding and 1px border on each side.
  const popupWidth = popupBounds ? Math.min(34 * selectionActions.length + 6, popupBounds.width) : undefined;
  const visibleSelectionPopup = selectionPopup && popupBounds && frameBounds && popupWidth
    ? { ...selectionPopup, x: Math.min(Math.max(selectionPopup.x, popupBounds.left - frameBounds.left + popupWidth / 2),
        popupBounds.right - frameBounds.left - popupWidth / 2) }
    : selectionPopup;
  return (
    <div ref={rootRef} className="pdfjs-viewer" data-page-layout={layout} data-scale-mode={scaleMode} data-overview={showingOverview || undefined} onKeyDown={handleRootKeyDown}>
      <div className="pdfjs-viewer__chrome-header">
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
        {hasSidebarSlot && <div ref={sidebarHeaderRef} className="pdfjs-viewer__sidebar-header" />}
      </div>

      <div className="pdfjs-viewer__chrome-body">
        <div className="pdfjs-viewer__main">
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
              <PdfSelectionHighlights highlightRects={highlightRects} />
            </div>

            {layout === "double" && status === "ready" && !showingOverview && renderBookLeaves?.({ page, stageRef, containerRef })}

            {overviewDocument && <PdfPageOverview key={overviewDocument.generation} pdf={overviewDocument.pdf}
              active={showingOverview} page={page} pageOne={pageOne} onSetPageOne={onSetPageOne} onSelect={goToPage} rasterizePage={withPdfPageRaster} />}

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

            {!showingOverview && visibleSelectionPopup && selectionHost && <PdfSelectionActionOverlay
              selectionPopup={visibleSelectionPopup} popupWidth={popupWidth} selectionHost={selectionHost} selectionActions={selectionActions}
              feedback={feedback} runSelectionAction={runSelectionAction} />}
          </div>
        </div>
        {hasSidebarSlot && <aside ref={sidebarBodyRef} className="pdfjs-viewer__sidebar-body" />}
      </div>
      {hasSidebarSlot && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          tabIndex={0}
          className="pdfjs-viewer__sidebar-resizer"
          onPointerDown={handleSidebarResizeStart}
          onDoubleClick={handleSidebarResizeReset}
          onKeyDown={handleSidebarResizeKeyDown}
        />
      )}
    </div>
  );
}
