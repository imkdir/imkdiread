import { ReaderBookLeaves, type BookLeafContent } from "./ReaderBookLeaves";
import { useBookLeaves } from "../../services/bookLeaves";
import { rightBookPage } from "../../ui/pdf/bookLeafPlacement";
import { QuotePageSourceContext } from "../QuotePageSourceContext";
import type { HostedQuoteSources, PageAttachment } from "../../services/quotePageContext";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { useWorkInfoNavigation } from "../../hooks/useWorkInfoNavigation";
import { useOutletContext } from "react-router-dom";
import type { ReaderLayoutOutletContext } from "../ReaderLayout";
import { useAuth } from "../AuthContext";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { QuoteConversationWorkspace } from "../QuoteConversationWorkspace";
import { buildLocalPdfUrl } from "../../services/detailPageService";
import { createPdfHighlight, deletePdfHighlight, updatePdfHighlight, pdfHighlightsQuery } from "../../services/pdfHighlightsService";
import type { PdfHighlightAppearance } from "../../domain/pdf";
import { DEFAULT_PDF_HIGHLIGHT_COLOR, normalizePdfHighlightColor } from "../../services/appearance";
import { useSharedQuery } from "../../hooks/useSharedQuery";
import { saveQuoteConversation, updateQuoteConversation } from "../../services/quoteConversationService";
import { normalizeReaderLayout, normalizeReaderSideButton, type PdfViewerEngine } from "../../services/personalLibrary";
import { pageLayoutTargets, ReaderSideButton, type CapturedQuote, type PdfBandCapture, type PdfSidebarSlot, type SavedQuoteAction } from "../../ui/pdf";
import { normalizeQuoteText, type AttachQuoteHandler } from "../../utils/quoteText";
import { BookmarkAnchor, BookmarkHandle, closeOverlappingBookmark, releaseBookmarkForTransfer, PanelIssue, PanelShell, useActiveBookmarkPanelEdge, useSidebarHost } from "../../ui/panel";
import { PaneShell, PaneSlot, PaneSplit, PaneDragHeader, usePaneSplitGeometry } from "../../ui/pane";
import type { Quote } from "../../types";
import { FocusGuide } from "./FocusGuide";
import { ReaderPreferences, type ReaderPreferencePage } from "../ReaderPreferences";
import type { ReaderPreviewSource } from "../../services/readerFilePreview";
import { ReaderPreviewNavigation, ReaderPreviewRetention } from "./ReaderPreviewNavigation";
import { useReaderPreviewCache } from "../../hooks/useReaderPreviewCache";
import { PDFJS_TOOLBAR_HEIGHT, PdfViewer, PendingPdfChrome, preloadPdfJsViewer } from "./PdfViewer";

const MIN_CONVERSATION_WIDTH = 430;
const DICTIONARY_PASTE_PATTERN = /^[\p{L}\p{M}\s]+$/u;

export function ReaderWorkspace({
  workId, logicalWorkId, title, subtitle, artworkUrl, viewerUrl, viewerBlob, viewerPreviewSource, viewerPreviewRevision, viewerPreviewPending, hostedQuoteSources, sourcePdf, onSelectQuotePdf, sourceAssociationId, onSelectQuoteAssociation,
  canUsePdfPage, onPdfPageCount, onBuiltinFallback, viewerAssociationId = sourceAssociationId, emptyViewer, backgroundUrl, quotes, initialQuoteId, initialQuote,
  pageOne, onSetPageOne, savedPage, bookmarkPages, isSavingProgress = false, onSaveProgressPage, onRemoveBookmarkPage,
  onQuotesChanged, closeBookInfo, bookInfoTransfer, children, quoteError, quotePublication, bookLeafContent,
}: {
  workId: string;
  logicalWorkId?: string;
  title: string;
  subtitle?: string;
  artworkUrl?: string | null;
  viewerUrl?: string | null;
  viewerBlob?: Blob;
  viewerPreviewSource?: ReaderPreviewSource;
  viewerPreviewRevision?: string;
  viewerPreviewPending?: boolean;
  hostedQuoteSources?: HostedQuoteSources;
  sourcePdf?: string;
  onSelectQuotePdf?: (filename: string, page: number) => boolean;
  sourceAssociationId?: string;
  viewerAssociationId?: string;
  onSelectQuoteAssociation?: (associationId: string, page: number) => boolean;
  canUsePdfPage?: (page: number, pdfLength?: number) => boolean;
  onPdfPageCount?: (count: number) => void;
  onBuiltinFallback?: () => void;
  emptyViewer: ReactNode;
  backgroundUrl?: string | null;
  quotes: Quote[];
  initialQuoteId?: number | null;
  initialQuote?: Quote | null;
  pageOne?: number | null;
  onSetPageOne?: (page: number | null) => Promise<void>;
  savedPage?: number | null;
  bookmarkPages?: readonly number[];
  isSavingProgress?: boolean;
  onSaveProgressPage?: (pageNumber: number) => Promise<boolean>;
  onRemoveBookmarkPage?: (pageNumber: number) => Promise<boolean>;
  onQuotesChanged: () => void;
  closeBookInfo?: () => void;
  bookInfoTransfer?: Pick<ReturnType<typeof useWorkInfoNavigation>, "transfer" | "beginDetach" | "cancelDetach" | "acceptDetach" | "finishDetach">;
  bookLeafContent?: BookLeafContent;
  children: ReactNode;
  quoteError?: string;
  quotePublication?: (quote: Quote) => string | undefined;
}) {
  const { user, scope } = useAuth();
  const previewCache = useReaderPreviewCache(workId, user?.id);
  const readerLayout = useOutletContext<ReaderLayoutOutletContext | undefined>();
  const mobile = readerLayout?.mobile ?? false;
  const { snapshot } = usePersonalLibrary();
  const { probeRef, narrow, fitsCompanion } = usePaneSplitGeometry(MIN_CONVERSATION_WIDTH);
  const [placement, setPlacement] = useState<"inline" | "collapsed" | "bookmark">("inline");
  const [fallbackUrl, setFallbackUrl] = useState<string>();
  const viewerKey = JSON.stringify([viewerUrl, viewerAssociationId]);
  const [pageJump, setPageJump] = useState<{ viewerKey: string; page: number; serial: number }>();
  if (pageJump && pageJump.viewerKey !== viewerKey) setPageJump(undefined);
  const activeJump = pageJump?.viewerKey === viewerKey ? pageJump : undefined;
  const effectiveViewerUrl = viewerUrl && activeJump ? buildLocalPdfUrl(viewerUrl, activeJump.page) : viewerUrl;
  const [visiblePageState, setVisiblePageState] = useState<{ viewerKey: string; page: number; total: number }>();
  const bandCaptureRef = useRef<PdfBandCapture | null>(null);
  const pendingConversationExcerpt = useRef<{ ref: PageAttachment; text: string } | undefined>(undefined);
  const pendingPreviewSeek = useRef<{ viewerKey?: string; associationId: string; source?: ReaderPreviewSource; page: number } | undefined>(undefined);
  const attachQuoteRef = useRef<AttachQuoteHandler | null>(null);
  const quoteSavedRef = useRef<(() => void) | null>(null);
  const savedQuoteActionRef = useRef<((action: SavedQuoteAction, quoteId: number) => Promise<boolean | void>) | null>(null);
  const registerSavedQuoteAction = useCallback((handler: typeof savedQuoteActionRef.current) => { savedQuoteActionRef.current = handler; }, []);
  const handleSavedQuoteAction = useCallback(async (action: SavedQuoteAction, id: number) => {
    if (!savedQuoteActionRef.current) throw new Error("Quote workspace is unavailable.");
    return savedQuoteActionRef.current(action, id);
  }, []);
  const conversationPanel = useRef<HTMLElement>(null);
  const companionId = user ? "conversation" : "quotes";
  const initialCompanionOnRight = Boolean(user) && snapshot.preferences.showConversationOnLeft === false;
  const hasPdf = Boolean(viewerUrl);
  const preferredEngine: PdfViewerEngine = snapshot.preferences.pdfViewer ?? "pdfjs";
  const engine: PdfViewerEngine = preferredEngine === "pdfjs" && (!viewerUrl || fallbackUrl !== viewerUrl) ? "pdfjs" : "builtin";
  const preferredLayout = normalizeReaderLayout(snapshot.preferences.readerLayout);
  const layout = engine === "pdfjs" ? preferredLayout : "continuous";
  const doublePage = layout === "double";
  const sidebarHost = useSidebarHost();
  const usesReaderSidebar = engine === "pdfjs" && !mobile && Boolean(sidebarHost);
  const setRendererFallback = sidebarHost?.setRendererFallback;
  useLayoutEffect(() => {
    if (!setRendererFallback) return;
    setRendererFallback(engine === "builtin" && preferredEngine === "pdfjs");
    return () => setRendererFallback(false);
  }, [engine, preferredEngine, setRendererFallback]);
  const [preferenceRequest, setPreferenceRequest] = useState<{ page: ReaderPreferencePage; token: number }>();
  const [readerPreferencesOpen, setReaderPreferencesOpen] = useState(false);
  const closeReaderPreferences = useCallback(() => setReaderPreferencesOpen(false), []);
  const openReaderPreferences = useCallback((page: ReaderPreferencePage = "Reader") => {
    setPreferenceRequest(previous => ({ page, token: (previous?.token ?? 0) + 1 }));
    setReaderPreferencesOpen(true);
  }, []);
  const toggleReaderPreferences = useCallback(() => {
    if (readerPreferencesOpen) closeReaderPreferences();
    else openReaderPreferences();
  }, [readerPreferencesOpen, closeReaderPreferences, openReaderPreferences]);
  const pdfSidebarSlot = useMemo<PdfSidebarSlot | undefined>(() => {
    if (!usesReaderSidebar || !sidebarHost) return undefined;
    return {
      activeKind: sidebarHost.activeKind,
      closingKind: sidebarHost.closingKind,
      onMountSlots: sidebarHost.mountSlots,
      onCloseAnimationEnd: sidebarHost.finishClose,
    };
  }, [usesReaderSidebar, sidebarHost]);
  const [loupeEnabled, setLoupeEnabled] = useState(false);
  const [prevLoupeContext, setPrevLoupeContext] = useState({ viewerKey, doublePage });
  if (prevLoupeContext.viewerKey !== viewerKey || prevLoupeContext.doublePage !== doublePage) {
    setPrevLoupeContext({ viewerKey, doublePage });
    setLoupeEnabled(false);
  }
  const paginated = layout !== "continuous";
  const guestBookmark = !user && (mobile || narrow || doublePage || usesReaderSidebar);
  const inline = !usesReaderSidebar && !doublePage && (user ? !narrow && placement === "inline" : !guestBookmark);
  const open = Boolean(user) && placement === "bookmark";
  const needsHostHeader = inline && (!viewerUrl || engine === "builtin");
  const previewSource = viewerPreviewSource ?? viewerUrl ?? undefined;
  useEffect(() => {
    if (preferredEngine === "pdfjs" && !viewerUrl && sourceAssociationId) preloadPdfJsViewer();
  }, [preferredEngine, viewerUrl, sourceAssociationId]);
  const savedQuoteAnchors = useMemo(() => quotes.flatMap(quote => {
    if (!user || quote.user_id !== user.id || (sourceAssociationId !== undefined && viewerAssociationId !== sourceAssociationId)) return [];
    const page = quote.page_number;
    if (!page || !Number.isSafeInteger(page) || page < 1) return [];
    // Hosted quote records use the filename; private ones use their association.
    if (quote.source_association_id ? quote.source_association_id !== sourceAssociationId :
      !sourcePdf || quote.source_pdf !== sourcePdf) return [];
    return [{ id: quote.id, page, text: quote.quote }];
  }), [quotes, sourcePdf, sourceAssociationId, viewerAssociationId, user]);
  const highlightsOwner = useMemo(() => user ? pdfHighlightsQuery(scope, workId) : undefined, [scope, user, workId]);
  const highlightsQuery = useSharedQuery(highlightsOwner);
  useEffect(() => {
    if (highlightsOwner) void highlightsOwner.load();
  }, [highlightsOwner]);
  const savedHighlightAnchors = useMemo(() => (highlightsQuery.data ?? []).flatMap(highlight => {
    if (!user || (sourceAssociationId !== undefined && viewerAssociationId !== sourceAssociationId)) return [];
    const page = highlight.page_number;
    if (!page || !Number.isSafeInteger(page) || page < 1) return [];
    if (highlight.source_association_id ? highlight.source_association_id !== sourceAssociationId :
      !sourcePdf || highlight.source_pdf !== sourcePdf) return [];
    return [{ id: highlight.id, page, text: highlight.text, style: highlight.style === "marker" ? "marker" as const : "underline" as const, color: normalizePdfHighlightColor(highlight.color ?? "") }];
  }), [highlightsQuery.data, sourcePdf, sourceAssociationId, viewerAssociationId, user]);
  const visiblePage = visiblePageState?.viewerKey === viewerKey ? visiblePageState.page : undefined;
  const visiblePageCount = visiblePageState?.viewerKey === viewerKey ? visiblePageState.total : undefined;
  const bookLeafSource = viewerAssociationId;
  const showBookLeaves = doublePage && !mobile && Boolean(user && bookLeafContent && viewerUrl);
  const bookLeaves = useBookLeaves(scope, workId, bookLeafSource, showBookLeaves);
  const [panelRelease, setPanelRelease] = useState<{ id: string; spreadRect: DOMRect; page: number; viewerKey: string }>();
  const [bookLeafArrival, setBookLeafArrival] = useState<{ id: string; rect: DOMRect; page: number; viewerKey: string }>();
  const arrivalRef = useRef(bookLeafArrival);
  useLayoutEffect(() => { arrivalRef.current = bookLeafArrival; }, [bookLeafArrival]);
  const finishDetach = bookInfoTransfer?.finishDetach;
  const cancelDetach = bookInfoTransfer?.cancelDetach;
  const finishBookLeafArrival = useCallback((id: string) => {
    if (arrivalRef.current?.id !== id) return;
    setBookLeafArrival(undefined);
    setPanelRelease(undefined);
    finishDetach?.();
  }, [finishDetach]);
  // A different reader/document cannot complete the old presentation flight.
  // Keep the already committed bookmark, but never strand its handle.
  useEffect(() => {
    if (!panelRelease || (doublePage && !mobile && panelRelease.viewerKey === viewerKey)) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (bookLeafArrival) finishBookLeafArrival(bookLeafArrival.id);
      else { setPanelRelease(undefined); cancelDetach?.(); }
    });
    return () => { cancelled = true; };
  }, [panelRelease, doublePage, mobile, viewerKey, bookLeafArrival, finishBookLeafArrival, cancelDetach]);
  const bookmarkPanelEdge = useActiveBookmarkPanelEdge(doublePage, panelRelease ? "reader-menu-panel" : undefined);
  const detachBookInfo = showBookLeaves && bookLeafContent && bookLeafSource && visiblePage && bookInfoTransfer ? {
    admit: (panel: HTMLElement) => Boolean(closeBookInfo) && !bookInfoTransfer.transfer && panel.id === "reader-menu-panel" && !panel.closest(".is-closed") && !!panel.querySelector("[data-work-info-overview]"),
    begin: (panel: HTMLElement) => {
      const container = panel.closest(".detail-page--reader")?.querySelector<HTMLElement>(".pdfjs-viewer__container");
      const right = container && rightBookPage(container, visiblePage, pageOne);
      const host = panel.closest<HTMLElement>(".plato-slide-panel");
      if (!container || !right || !host || container.closest("[data-overview]") ||
          container.parentElement?.dataset.pdfPageCurling || container.parentElement?.dataset.bookLeafCurling ||
          (canUsePdfPage && !canUsePdfPage(right.page, visiblePageCount))) return false;
      const spreadRect = (right.node.closest(".spread") ?? right.node).getBoundingClientRect();
      // At the drag threshold the original panel becomes the held paper.
      // Release its clearance before the next paint, not on ordinary close.
      flushSync(() => {
        setPanelRelease({ id: crypto.randomUUID(), spreadRect, page: right.page, viewerKey });
        releaseBookmarkForTransfer(host);
        bookInfoTransfer.beginDetach();
      });
      return true;
    },
    cancel: () => {
      setPanelRelease(undefined);
      bookInfoTransfer.cancelDetach();
    },
    drop: (x: number, y: number, panel: HTMLElement) => {
      const container = panel.closest(".detail-page--reader")?.querySelector<HTMLElement>(".pdfjs-viewer__container");
      if (!closeBookInfo || !panelRelease || bookInfoTransfer.transfer !== "dragging" || !container || container.closest("[data-overview]") || container.parentElement?.dataset.pdfPageCurling || container.parentElement?.dataset.bookLeafCurling) return false;
      const right = rightBookPage(container, visiblePage, pageOne);
      if (!right || (canUsePdfPage && !canUsePdfPage(right.page, visiblePageCount))) return false;
      const viewport = container.getBoundingClientRect();
      const bounds = (right.node.closest(".spread") ?? right.node).getBoundingClientRect();
      if (x < Math.max(bounds.left, viewport.left) || x > Math.min(bounds.right, viewport.right) ||
          y < Math.max(bounds.top, viewport.top) || y > Math.min(bounds.bottom, viewport.bottom)) return false;
      const rect = panel.getBoundingClientRect();
      let id: string | undefined;
      // The durable leaf and retired panel are published in the same commit.
      // If admission fails, the real panel remains in hand and returns home.
      flushSync(() => {
        id = bookLeaves.create(right.page, bookLeafContent.introduction ?? "");
        if (!id) return;
        setBookLeafArrival({ id, rect, page: right.page, viewerKey });
        bookInfoTransfer.acceptDetach();
      });
      return Boolean(id);
    },
  } : undefined;

  const currentBookmark = user && engine === "pdfjs" && onSaveProgressPage && visiblePage &&
    (!canUsePdfPage || canUsePdfPage(visiblePage, visiblePageCount)) ? {
      page: visiblePage,
      saved: bookmarkPages?.includes(visiblePage) ?? savedPage === visiblePage,
      saving: isSavingProgress,
      onSave: () => onSaveProgressPage(visiblePage),
      onRemove: onRemoveBookmarkPage ? () => onRemoveBookmarkPage(visiblePage) : undefined,
    } : undefined;

  const reveal = useCallback(() => {
    const fits = !usesReaderSidebar && !doublePage && fitsCompanion();
    setPlacement((current) => fits && current === "inline" ? "inline" : "bookmark");
  }, [usesReaderSidebar, doublePage, fitsCompanion]);

  const collapse = useCallback(() => {
    setPlacement("collapsed");
    window.requestAnimationFrame(() => {
      document.getElementById("reader-conversation-bookmark")?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => { document.title = previous; };
  }, [title]);

  useEffect(() => {
    if (open) conversationPanel.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    const escape = (event: Event) => {
      if (event.defaultPrevented || readerPreferencesOpen) return;
      if (closeBookInfo) closeBookInfo();
      else if (open) collapse();
      else if (guestBookmark && document.getElementById("reader-quotes-bookmark")?.getAttribute("aria-expanded") === "true") return;
      else if (!hasPdf) return;
      event.preventDefault();
    };
    window.addEventListener("app-escape", escape);
    return () => window.removeEventListener("app-escape", escape);
  }, [closeBookInfo, collapse, guestBookmark, hasPdf, open, readerPreferencesOpen]);

  useEffect(() => {
    if (!user) return;
    function paste(event: ClipboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea"))) return;
      const text = event.clipboardData?.getData("text/plain").trim();
      if (event.defaultPrevented || !text) return;
      const quote = normalizeQuoteText(text);
      if (DICTIONARY_PASTE_PATTERN.test(quote.replace(/\s+/g, " ").trim())) return;
      event.preventDefault();
      attachQuoteRef.current?.({ quote });
      reveal();
    }
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [reveal, user]);

  const handleCaptureQuote = useCallback(({ quote, pageNumber }: CapturedQuote) => {
    if (pageNumber && sourceAssociationId !== undefined && viewerAssociationId !== sourceAssociationId) return false;
    if (pageNumber && canUsePdfPage && !canUsePdfPage(pageNumber, visiblePageCount)) return false;
    const attached = attachQuoteRef.current?.({ quote, pageNumber, ...(pageNumber ? { sourcePdf, sourceAssociationId } : {}) }) ?? false;
    if (attached) reveal();
    return attached;
  }, [canUsePdfPage, reveal, sourceAssociationId, sourcePdf, viewerAssociationId, visiblePageCount]);

  const registerAttachQuote = useCallback(
    (handler: AttachQuoteHandler | null) => {
      attachQuoteRef.current = handler;
    },
    [],
  );

  const handleSaveCapturedQuote = useCallback(async ({ quote, pageNumber, quoteId }: CapturedQuote) => {
    if (pageNumber && sourceAssociationId !== undefined && viewerAssociationId !== sourceAssociationId) throw new Error("The PDF source is changing.");
    if (pageNumber && canUsePdfPage && !canUsePdfPage(pageNumber, visiblePageCount)) {
      throw new Error("This page is outside the Work’s PDF range.");
    }
    const savedHandler = quoteSavedRef.current;
    if (quoteId !== undefined && !savedQuoteAnchors.some(anchor => anchor.id === quoteId && anchor.page === pageNumber)) throw new Error("The saved quote no longer belongs to this PDF page.");
    if (quoteId === undefined) await saveQuoteConversation(workId, { quote, pageNumber, ...(pageNumber ? { sourcePdf, sourceAssociationId } : {}) });
    else await updateQuoteConversation(quoteId, { quote, pageNumber });
    // The save can outlive a route change. Never notify a different
    // mounted quote workspace.
    if (!savedHandler || quoteSavedRef.current !== savedHandler) return;
    onQuotesChanged();
    savedHandler();
  }, [canUsePdfPage, onQuotesChanged, savedQuoteAnchors, sourceAssociationId, sourcePdf, viewerAssociationId, visiblePageCount, workId]);

  const handleHighlight = useCallback(async ({ quote, pageNumber }: CapturedQuote, appearance: PdfHighlightAppearance) => {
    if (!pageNumber || !Number.isSafeInteger(pageNumber) || pageNumber < 1) {
      throw new Error("Choose a PDF page to highlight.");
    }
    if (sourceAssociationId !== undefined && viewerAssociationId !== sourceAssociationId) {
      throw new Error("The PDF source is changing.");
    }
    if (canUsePdfPage && !canUsePdfPage(pageNumber, visiblePageCount)) {
      throw new Error("This page is outside the Work’s PDF range.");
    }
    await createPdfHighlight(scope, workId, {
      text: quote,
      pageNumber,
      sourcePdf,
      sourceAssociationId,
      ...appearance,
    });
  }, [canUsePdfPage, scope, sourceAssociationId, sourcePdf, viewerAssociationId, visiblePageCount, workId]);

  const handleUpdateHighlight = useCallback(async (highlightId: number, appearance: PdfHighlightAppearance) => {
    await updatePdfHighlight(scope, workId, highlightId, appearance);
  }, [scope, workId]);

  const handleDeleteHighlight = useCallback(async (highlightId: number) => {
    await deletePdfHighlight(scope, workId, highlightId);
    return true;
  }, [scope, workId]);

  const registerQuoteSaved = useCallback(
    (handler: (() => void) | null) => {
      quoteSavedRef.current = handler;
    },
    [],
  );

  const handleJumpToPage = useCallback((pageNumber: number, quote: Quote) => {
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) return false;
    // Explicit edition provenance must not send the reader to a different PDF.
    if (quote.source_association_id && quote.source_association_id !== sourceAssociationId) {
      return onSelectQuoteAssociation?.(quote.source_association_id, pageNumber) ?? false;
    }
    if (quote.source_pdf && quote.source_pdf !== sourcePdf) return onSelectQuotePdf?.(quote.source_pdf, pageNumber) ?? false;
    if (canUsePdfPage && !canUsePdfPage(pageNumber, visiblePageCount)) return quote.source_pdf ? onSelectQuotePdf?.(quote.source_pdf, pageNumber) ?? false : false;
    if (!viewerUrl) return false;
    if (engine === "pdfjs" && bandCaptureRef.current) {
      bandCaptureRef.current.goToPage(pageNumber);
    } else {
      // The browser's built-in viewer has no imperative page API. Reopen the
      // iframe with the requested fragment even for repeated jumps to one page.
      setPageJump((previous) => ({ viewerKey, page: pageNumber, serial: (previous?.serial ?? 0) + 1 }));
    }
    return true;
  }, [canUsePdfPage, engine, onSelectQuoteAssociation, onSelectQuotePdf, sourceAssociationId, sourcePdf, viewerKey, viewerUrl, visiblePageCount]);

  const seekPreviewPage = useCallback((associationId: string, page: number) => {
    if (associationId !== viewerAssociationId || !Number.isSafeInteger(page) || page < 1) return;
    if (!viewerUrl) {
      if (viewerPreviewPending && viewerPreviewSource) pendingPreviewSeek.current = { associationId, source: viewerPreviewSource, page };
      return;
    }
    if (visiblePageCount !== undefined && visiblePageCount > 0) page = Math.min(page, visiblePageCount);
    // Covers use physical PDF coordinates (including front matter). Do not
    // apply the Work's reading-range restriction or save a bookmark here.
    if (engine === "pdfjs") {
      if (bandCaptureRef.current) bandCaptureRef.current.goToPage(page);
      else pendingPreviewSeek.current = { viewerKey, associationId, source: previewSource, page };
    }
    else setPageJump(previous => ({ viewerKey, page, serial: (previous?.serial ?? 0) + 1 }));
  }, [viewerAssociationId, viewerUrl, visiblePageCount, engine, viewerKey, viewerPreviewPending, viewerPreviewSource, previewSource]);

  const handleLookupWord = useCallback((rawText: string) => {
    const collapsed = rawText.replace(/\s+/g, " ").trim();
    const cleaned = collapsed.replace(/^[\s"'“”‘’()[\]{}.,;:!?—–-]+|[\s"'“”‘’()[\]{}.,;:!?—–-]+$/g, "");
    const query = cleaned || collapsed;
    if (!query) return;
    window.dispatchEvent(new CustomEvent("open-dictionary", { detail: { query } }));
  }, []);

  const handleAskBand = useCallback(async (bandTop: number, bandBottom: number) => {
    const captured = await bandCaptureRef.current?.captureViewportBand(bandTop, bandBottom);
    if (!captured?.quote) return false;
    return handleCaptureQuote(captured);
  }, [handleCaptureQuote]);

  const handleSaveBand = useCallback(async (bandTop: number, bandBottom: number) => {
    const captured = await bandCaptureRef.current?.captureViewportBand(bandTop, bandBottom);
    if (!captured?.quote) return false;
    await handleSaveCapturedQuote(captured);
    return true;
  }, [handleSaveCapturedQuote]);

  const registerBandCapture = useCallback((handle: PdfBandCapture | null) => {
    bandCaptureRef.current = handle;
    if (handle) {
      const citation = pendingConversationExcerpt.current;
      if (citation && (citation.ref.sourceAssociationId ? citation.ref.sourceAssociationId === viewerAssociationId && viewerAssociationId === sourceAssociationId : citation.ref.sourcePdf === sourcePdf)) {
        pendingConversationExcerpt.current = undefined;
        handle.highlightExcerpt(citation.ref.pageNumber, citation.text);
      }
      const pending = pendingPreviewSeek.current;
      pendingPreviewSeek.current = undefined;
      if (pending && pending.associationId === viewerAssociationId &&
          (pending.viewerKey === viewerKey || (!pending.viewerKey && pending.source === previewSource))) {
        handle.goToPage(pending.page);
      }
    }
  }, [viewerKey, viewerAssociationId, previewSource, sourceAssociationId, sourcePdf]);

  const handleFallbackToBuiltin = useCallback(() => {
    if (viewerUrl) { setFallbackUrl(viewerUrl); onBuiltinFallback?.(); }
  }, [viewerUrl, onBuiltinFallback]);

  const handlePageChange = useCallback((page: number, total: number) => {
    if (!viewerUrl) return;
    onPdfPageCount?.(total);
    setVisiblePageState((current) =>
      current?.viewerKey === viewerKey && current.page === page && current.total === total
        ? current
        : { viewerKey, page, total },
    );
  }, [viewerKey, viewerUrl, onPdfPageCount]);

  const samePageSource = useCallback((ref: PageAttachment) => ref.sourceAssociationId
    ? ref.sourceAssociationId === viewerAssociationId && viewerAssociationId === sourceAssociationId
    : Boolean(ref.sourcePdf && ref.sourcePdf === sourcePdf), [viewerAssociationId, sourceAssociationId, sourcePdf]);
  const pageNavigation = useCallback((ref: PageAttachment, excerpt?: string) => {
    bandCaptureRef.current?.clearExcerpt();
    pendingConversationExcerpt.current = undefined;
    if (samePageSource(ref)) {
      if (bandCaptureRef.current) {
        if (excerpt) bandCaptureRef.current.highlightExcerpt(ref.pageNumber, excerpt);
        else bandCaptureRef.current.goToPage(ref.pageNumber);
        return true;
      }
      if (viewerUrl && engine === "builtin") {
        setPageJump(previous => ({ viewerKey, page: ref.pageNumber, serial: (previous?.serial ?? 0) + 1 }));
        return true;
      }
    }
    // A different file is navigable via its explicit source. Do not paint its excerpt on this document.
    if (excerpt) pendingConversationExcerpt.current = { ref, text: excerpt };
    const navigated = ref.sourceAssociationId ? onSelectQuoteAssociation?.(ref.sourceAssociationId, ref.pageNumber) ?? false
      : ref.sourcePdf ? onSelectQuotePdf?.(ref.sourcePdf, ref.pageNumber) ?? false : false;
    if (!navigated) pendingConversationExcerpt.current = undefined;
    return navigated;
  }, [samePageSource, onSelectQuoteAssociation, onSelectQuotePdf, viewerUrl, engine, viewerKey]);
  const quotePageSources = useMemo(() => ({ current: { sourcePdf, sourceAssociationId,
    source: sourceAssociationId && viewerAssociationId !== sourceAssociationId ? undefined : previewSource,
    revision: viewerPreviewRevision, blob: viewerBlob }, hosted: hostedQuoteSources,
    visiblePages: engine === "pdfjs" && viewerUrl && (sourcePdf || (sourceAssociationId && viewerAssociationId === sourceAssociationId)) ?
      () => (bandCaptureRef.current?.visiblePages() ?? []).map(pageNumber => ({ pageNumber, sourcePdf, sourceAssociationId })) : undefined,
    thumbnail: async (ref: PageAttachment) => samePageSource(ref) ? bandCaptureRef.current?.thumbnail(ref.pageNumber) : undefined,
    openPage: pageNavigation, clearHighlight: () => { pendingConversationExcerpt.current = undefined; bandCaptureRef.current?.clearExcerpt(); } }),
    [sourcePdf, sourceAssociationId, viewerAssociationId, previewSource, viewerPreviewRevision, viewerBlob, hostedQuoteSources, samePageSource, pageNavigation, engine, viewerUrl]);
  const workspace = <QuotePageSourceContext.Provider value={quotePageSources}><QuoteConversationWorkspace
    key={JSON.stringify([user?.id ?? null, workId, logicalWorkId ?? workId, initialQuoteId ?? null])}
    workId={workId} logicalWorkId={logicalWorkId} bookTitle={title} bookSubtitle={subtitle} artworkUrl={artworkUrl} quotes={quotes} quotePublication={quotePublication} initialQuoteId={initialQuoteId}
    initialQuote={initialQuote}
    guestBookmark={guestBookmark}
    conversationOpen={open || inline}
    conversationPresentation={user && !inline ? "bookmark" : "standalone"}
    onRegisterAttachQuote={registerAttachQuote}
    onRegisterQuoteSaved={registerQuoteSaved}
    onRegisterSavedQuoteAction={registerSavedQuoteAction}
    onJumpToPage={handleJumpToPage}
    onRefresh={onQuotesChanged} onRevealConversation={reveal}
    loadError={quoteError}
    onDock={open && !narrow && !doublePage && !usesReaderSidebar ? () => {
      setPlacement("inline");
      conversationPanel.current?.focus({ preventScroll: true });
    } : undefined}
  /></QuotePageSourceContext.Provider>;

  return (
    <div className="detail-page detail-page--reader" data-reader-layout={layout} data-book-leaf-detach={detachBookInfo && closeBookInfo ? true : undefined} style={{
      "--detail-page-border-image": backgroundUrl ? `url("${backgroundUrl}")` : "none",
    } as CSSProperties}>
      <PaneSplit initialCompanionOnRight={initialCompanionOnRight} storageKey={`plato.pane-order.reader-workspace.${user?.id ?? "guest"}`}
        companionId={companionId} primaryId="reader" reorderable={inline} minCompanionWidth={MIN_CONVERSATION_WIDTH} probeRef={probeRef} detach={detachBookInfo} onRightPaneClick={doublePage ? undefined : closeOverlappingBookmark}>
        <PaneSlot id={companionId} docked={inline}>
          {user ? (
            <PanelShell kind="conversation" size="conversation" sidebarSlot mode={inline ? "inline" : open ? "open" : "closed"}
              onToggle={() => open ? collapse() : setPlacement("bookmark")}
              onClose={() => setPlacement("collapsed")} panelRef={conversationPanel}>
              {workspace}
            </PanelShell>
          ) : workspace}
        </PaneSlot>
        <PaneSlot id="reader" primary>
          <PanelShell kind="reader" mode="inline">
            <PaneShell material="pane" blurBackdrop={!viewerUrl} className={needsHostHeader ? "plato-pane-shell--drag-header" : undefined}>
              {needsHostHeader && <PaneDragHeader>Reader</PaneDragHeader>}
              {user && (viewerUrl || usesReaderSidebar) && <PanelShell kind="reader-preferences" sidebarSlot restorePreviousSidebarPane hideBookmark={engine === "pdfjs"}
                mode={readerPreferencesOpen ? "open" : "closed"} onToggle={toggleReaderPreferences} onClose={closeReaderPreferences}>
                <ReaderPreferences key={preferenceRequest?.token ?? 0} initialPage={preferenceRequest?.page ?? "Reader"}
                  active={readerPreferencesOpen} onClose={closeReaderPreferences} standalone={!usesReaderSidebar} />
              </PanelShell>}
              {viewerUrl ? (
                <>
                  {doublePage && <BookmarkAnchor kind="loupe">
                    <BookmarkHandle kind="loupe" isOpen={loupeEnabled} onToggle={() => {
                      setLoupeEnabled(value => !value);
                      bandCaptureRef.current?.focusReader();
                    }} />
                  </BookmarkAnchor>}
                  <FocusGuide
                    supported={preferredLayout === "continuous"}
                    appearance={snapshot.preferences.readingGuideAppearance}
                    onOpenPreferences={user ? () => openReaderPreferences("Reading Guide") : undefined}
                    hideControlsUntilHover={snapshot.preferences.hideFocusControlsUntilHover === true}
                    toolbarHeight={engine === "pdfjs" ? PDFJS_TOOLBAR_HEIGHT : undefined}
                    onAskBand={user && engine === "pdfjs" ? handleAskBand : undefined}
                    onSaveBand={user && engine === "pdfjs" ? handleSaveBand : undefined}
                  >
                    <PdfViewer
                      engine={engine}
                      layout={layout} loupeEnabled={doublePage && loupeEnabled}
                      pageOne={pageOne}
                      onSetPageOne={onSetPageOne}
                      key={JSON.stringify([viewerAssociationId, activeJump?.serial])}
                      viewerUrl={effectiveViewerUrl ?? viewerUrl}
                      blob={viewerBlob}
                      savedQuoteAnchors={savedQuoteAnchors}
                      savedHighlightAnchors={savedHighlightAnchors}
                      highlightColor={snapshot.preferences.pdfHighlightColor ?? DEFAULT_PDF_HIGHLIGHT_COLOR}
                      bookmarkPages={showBookLeaves && bookLeaves.leaves.length ? [...(bookmarkPages ?? []), ...bookLeaves.leaves.map(leaf => leaf.page)] : bookmarkPages}
                      pageBookmark={currentBookmark}
                      onCaptureQuote={user ? handleCaptureQuote : undefined}
                      onSavedQuoteAction={user ? handleSavedQuoteAction : undefined}
                      onSaveQuote={user ? handleSaveCapturedQuote : undefined}
                      onHighlight={user ? handleHighlight : undefined}
                      onUpdateHighlight={user ? handleUpdateHighlight : undefined}
                      onDeleteHighlight={user ? handleDeleteHighlight : undefined}
                      onLookupWord={user ? handleLookupWord : undefined}
                      onPageChange={handlePageChange}
                      rightPanelEdge={doublePage ? bookmarkPanelEdge : null}
                      panelRelease={doublePage ? panelRelease : undefined}
                      sidebarSlot={pdfSidebarSlot}
                      readerPreferencesOpen={readerPreferencesOpen}
                      onToggleReaderPreferences={user ? toggleReaderPreferences : undefined}
                      renderBookLeaves={showBookLeaves && user && bookLeafContent && bookLeafSource && bookLeaves.leaves.length ? context =>
                        <ReaderBookLeaves {...context} key={JSON.stringify([user.id, workId, bookLeafSource])} pageOne={pageOne}
                          leaves={bookLeaves.leaves} content={bookLeafContent} onUpdate={bookLeaves.update} onRemove={bookLeaves.remove} arrival={bookLeafArrival?.viewerKey === viewerKey ? bookLeafArrival : undefined} onArrivalSettled={finishBookLeafArrival} /> : undefined}
                      documentSource={previewSource}
                      documentRevision={viewerPreviewRevision}
                      onRegisterBandCapture={registerBandCapture}
                      onFallbackToBuiltin={handleFallbackToBuiltin}
                    />
                  </FocusGuide>
                  {paginated && <ReaderSideButton mode={normalizeReaderSideButton(snapshot.preferences.readerSideButton)}
                    targets={pageLayoutTargets(layout, visiblePage ?? 0, visiblePageCount ?? 0, pageOne)}
                    onNavigate={direction => bandCaptureRef.current?.turnPage(direction)} />}
                </>
              ) : pdfSidebarSlot ? (
                <PendingPdfChrome sidebarSlot={pdfSidebarSlot}>
                  <div className="detail-pdf-placeholder">{emptyViewer}</div>
                </PendingPdfChrome>
              ) : (
                <div className="detail-pdf-placeholder">{emptyViewer}</div>
              )}
            </PaneShell>
          </PanelShell>
        </PaneSlot>
      </PaneSplit>
      {bookLeaves.error && <PanelIssue message={bookLeaves.error} action={<button type="button" onClick={bookLeaves.retry}>Retry</button>} dismissible={false} />}
      <ReaderPreviewRetention.Provider value={previewCache}>
        <ReaderPreviewNavigation.Provider value={{ viewerKey, associationId: viewerAssociationId, source: previewSource, blob: viewerBlob, pending: viewerPreviewPending && !viewerUrl, revision: viewerPreviewRevision, seek: seekPreviewPage }}>{children}</ReaderPreviewNavigation.Provider>
      </ReaderPreviewRetention.Provider>
    </div>
  );
}
