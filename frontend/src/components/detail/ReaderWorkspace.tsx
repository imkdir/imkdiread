import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useOutletContext } from "react-router-dom";
import type { ReaderLayoutOutletContext } from "../ReaderLayout";
import { useAuth } from "../AuthContext";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { QuoteConversationWorkspace } from "../QuoteConversationWorkspace";
import { provideReaderResume } from "../../services/readerResume";
import { buildLocalPdfUrl } from "../../services/detailPageService";
import { saveQuoteConversation } from "../../services/quoteConversationService";
import type { PdfViewerEngine } from "../../services/personalLibrary";
import { normalizeQuoteText, type AttachQuoteHandler } from "../../utils/quoteText";
import { SlidePanel } from "../../ui/panel";
import type { Quote } from "../../types";
import { FocusGuide } from "./FocusGuide";
import type { PDFDocumentLoadingTask } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ReaderPreviewSource } from "../../services/readerFilePreview";
import { ReaderPreviewNavigation } from "./ReaderPreviewNavigation";
import { PDFJS_TOOLBAR_HEIGHT, PdfViewer, preloadPdfJsViewer, type CapturedQuote, type PdfBandCapture } from "./PdfViewer";

const MIN_CONVERSATION_WIDTH = 430;
const DICTIONARY_PASTE_PATTERN = /^[\p{L}\p{M}\s]+$/u;

export function ReaderWorkspace({
  workId, logicalWorkId, title, subtitle, viewerUrl, viewerBlob, viewerPreviewSource, viewerPreviewPending, sourcePdf, onSelectQuotePdf, sourceAssociationId, onSelectQuoteAssociation,
  canUsePdfPage, onPdfPageCount, onBuiltinFallback, viewerAssociationId = sourceAssociationId, emptyViewer, backgroundUrl, quotes, initialQuoteId, initialQuote,
  savedPage, bookmarkPages, isSavingProgress = false, onSaveProgressPage,
  onQuotesChanged, closeBookInfo, children, quoteError, quotePublication,
}: {
  workId: string;
  logicalWorkId?: string;
  title: string;
  subtitle?: string;
  viewerUrl?: string | null;
  viewerBlob?: Blob;
  viewerPreviewSource?: ReaderPreviewSource;
  viewerPreviewPending?: boolean;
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
  savedPage?: number | null;
  bookmarkPages?: readonly number[];
  isSavingProgress?: boolean;
  onSaveProgressPage?: (pageNumber: number, pageCount?: number) => Promise<boolean>;
  onQuotesChanged: () => void;
  closeBookInfo?: () => void;
  children: ReactNode;
  quoteError?: string;
  quotePublication?: (quote: Quote) => string | undefined;
}) {
  const { user } = useAuth();
  const mobile = useOutletContext<ReaderLayoutOutletContext | undefined>()?.mobile ?? false;
  const { snapshot } = usePersonalLibrary();
  const [narrow, setNarrow] = useState(false);
  const [placement, setPlacement] = useState<"inline" | "collapsed" | "bookmark">("inline");
  const [fallbackUrl, setFallbackUrl] = useState<string>();
  const viewerKey = JSON.stringify([viewerUrl, viewerAssociationId]);
  const [pageJump, setPageJump] = useState<{ viewerKey: string; page: number; serial: number }>();
  if (pageJump && pageJump.viewerKey !== viewerKey) setPageJump(undefined);
  const activeJump = pageJump?.viewerKey === viewerKey ? pageJump : undefined;
  const effectiveViewerUrl = viewerUrl && activeJump ? buildLocalPdfUrl(viewerUrl, activeJump.page) : viewerUrl;
  const [visiblePageState, setVisiblePageState] = useState<{ viewerKey: string; page: number; total: number }>();
  const bandCaptureRef = useRef<PdfBandCapture | null>(null);
  const pendingPreviewSeek = useRef<{ viewerKey?: string; associationId: string; source?: ReaderPreviewSource; page: number } | undefined>(undefined);
  const attachQuoteRef = useRef<AttachQuoteHandler | null>(null);
  const quoteSavedRef = useRef<((options: { quoteId: number; share: boolean }) => void) | null>(null);
  const conversationPanel = useRef<HTMLElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const conversationOnRight = Boolean(user) && snapshot.preferences.showConversationOnLeft === false;
  const guestBookmark = !user && (mobile || narrow);
  const inline = user ? !narrow && placement === "inline" : !guestBookmark;
  const open = Boolean(user) && placement === "bookmark";
  const hasPdf = Boolean(viewerUrl);
  const preferredEngine: PdfViewerEngine = snapshot.preferences.pdfViewer ?? "pdfjs";
  const engine: PdfViewerEngine = preferredEngine === "pdfjs" && (!viewerUrl || fallbackUrl !== viewerUrl) ? "pdfjs" : "builtin";
  // The reader alone owns the loading task; children may borrow it, never destroy it.
  const documentIdentity = useMemo(() => ({ viewerKey, viewerBlob, engine }), [viewerKey, viewerBlob, engine]);
  const [readerDocument, setReaderDocument] = useState<{ identity: typeof documentIdentity; task: PDFDocumentLoadingTask }>();
  const registerDocument = useCallback((task: PDFDocumentLoadingTask | null) => {
    setReaderDocument(previous => task ? { identity: documentIdentity, task } : previous?.identity === documentIdentity ? undefined : previous);
  }, [documentIdentity]);
  const previewSource = viewerPreviewSource ?? viewerUrl ?? undefined;
  const previewDocument = engine === "pdfjs" && (viewerUrl || viewerPreviewPending)
    ? readerDocument?.identity === documentIdentity ? readerDocument.task : null
    : undefined;
  useEffect(() => {
    if (preferredEngine === "pdfjs" && !viewerUrl && sourceAssociationId) preloadPdfJsViewer();
  }, [preferredEngine, viewerUrl, sourceAssociationId]);
  const savedQuoteAnchors = useMemo(() => quotes.flatMap(quote => {
    if (!user || quote.user_id !== user.id) return [];
    const page = quote.page_number;
    if (!page || !Number.isSafeInteger(page) || page < 1) return [];
    // Hosted quote records use the filename; private ones use their association.
    if (quote.source_association_id ? quote.source_association_id !== sourceAssociationId :
      !sourcePdf || quote.source_pdf !== sourcePdf) return [];
    return [{ id: quote.id, page, text: quote.quote }];
  }), [quotes, sourcePdf, sourceAssociationId, user]);
  const visiblePage = visiblePageState?.viewerKey === viewerKey ? visiblePageState.page : undefined;
  const visiblePageCount = visiblePageState?.viewerKey === viewerKey ? visiblePageState.total : undefined;
  useLayoutEffect(() => {
    const params = new URLSearchParams();
    if (viewerAssociationId) params.set("association", viewerAssociationId);
    // PDF.js reports its live page; the native iframe only exposes its initial
    // or explicitly requested fragment. Do not promote either to a bookmark.
    const fragmentPage = Number(effectiveViewerUrl?.match(/[#&]page=(\d+)/)?.[1]);
    const page = visiblePage ?? (Number.isSafeInteger(fragmentPage) && fragmentPage > 0 ? fragmentPage : undefined);
    if (page && (!canUsePdfPage || canUsePdfPage(page, visiblePageCount))) params.set("page", String(page));
    const query = params.toString();
    return provideReaderResume(`/work/${encodeURIComponent(workId)}${query ? `?${query}` : ""}`);
  }, [workId, viewerAssociationId, effectiveViewerUrl, visiblePage, visiblePageCount, canUsePdfPage]);

  const reveal = useCallback(() => {
    const fits = (measure.current?.getBoundingClientRect().width ?? Infinity) >= MIN_CONVERSATION_WIDTH;
    setPlacement((current) => fits && current === "inline" ? "inline" : "bookmark");
  }, []);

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

  useLayoutEffect(() => {
    const probe = measure.current;
    const split = probe?.parentElement;
    if (!probe || !split) return;
    const root = document.documentElement.style;
    const update = () => {
      // Bookmark geometry belongs to the physical right edge of the split,
      // not to the PDF pane (which may be on the left).
      const rect = split.getBoundingClientRect();
      split.style.setProperty("--detail-reader-width", rect.width + "px");
      root.setProperty("--reader-split-right", window.innerWidth - rect.right + "px");
      root.setProperty("--reader-split-top", rect.top + "px");
      root.setProperty("--reader-split-height", rect.height + "px");
      setNarrow(probe.getBoundingClientRect().width < MIN_CONVERSATION_WIDTH);
    };
    update();
    const observer = new ResizeObserver(update);
    for (const element of [probe, split]) observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      for (const name of ["--reader-split-right", "--reader-split-top", "--reader-split-height"]) root.removeProperty(name);
    };
  }, []);

  useEffect(() => {
    if (open) conversationPanel.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    const escape = (event: Event) => {
      if (event.defaultPrevented) return;
      if (closeBookInfo) closeBookInfo();
      else if (open) collapse();
      else if (guestBookmark && document.getElementById("reader-quotes-bookmark")?.getAttribute("aria-expanded") === "true") return;
      else if (!hasPdf) return;
      event.preventDefault();
    };
    window.addEventListener("app-escape", escape);
    return () => window.removeEventListener("app-escape", escape);
  }, [closeBookInfo, collapse, guestBookmark, hasPdf, open]);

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
    if (pageNumber && canUsePdfPage && !canUsePdfPage(pageNumber, visiblePageCount)) return false;
    const attached = attachQuoteRef.current?.({ quote, pageNumber, ...(pageNumber ? { sourcePdf, sourceAssociationId } : {}) }) ?? false;
    reveal();
    return attached;
  }, [canUsePdfPage, reveal, sourceAssociationId, sourcePdf, visiblePageCount]);

  const registerAttachQuote = useCallback(
    (handler: AttachQuoteHandler | null) => {
      attachQuoteRef.current = handler;
    },
    [],
  );

  const handleSaveCapturedQuote = useCallback(async ({ quote, pageNumber }: CapturedQuote) => {
    if (pageNumber && canUsePdfPage && !canUsePdfPage(pageNumber, visiblePageCount)) {
      throw new Error("This page is outside the Work’s PDF range.");
    }
    const savedHandler = quoteSavedRef.current;
    const saved = await saveQuoteConversation(workId, { quote, pageNumber, ...(pageNumber ? { sourcePdf, sourceAssociationId } : {}) });
    // The save can outlive a route change. Never launch a share dialog in
    // a different mounted quote workspace.
    if (!savedHandler || quoteSavedRef.current !== savedHandler) return;
    onQuotesChanged();
    savedHandler({ quoteId: saved.id, share: snapshot.preferences.shareQuoteOnSave === true });
  }, [canUsePdfPage, onQuotesChanged, snapshot.preferences.shareQuoteOnSave, sourceAssociationId, sourcePdf, visiblePageCount, workId]);

  const registerQuoteSaved = useCallback(
    (handler: ((options: { quoteId: number; share: boolean }) => void) | null) => {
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
      const pending = pendingPreviewSeek.current;
      pendingPreviewSeek.current = undefined;
      if (pending && pending.associationId === viewerAssociationId &&
          (pending.viewerKey === viewerKey || (!pending.viewerKey && pending.source === previewSource))) {
        handle.goToPage(pending.page);
      }
    }
  }, [viewerKey, viewerAssociationId, previewSource]);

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

  const workspace = <QuoteConversationWorkspace
    key={JSON.stringify([user?.id ?? null, workId, logicalWorkId ?? workId, initialQuoteId ?? null])}
    workId={workId} logicalWorkId={logicalWorkId} bookTitle={title} bookSubtitle={subtitle} quotes={quotes} quotePublication={quotePublication} initialQuoteId={initialQuoteId}
    initialQuote={initialQuote}
    guestBookmark={guestBookmark}
    conversationPresentation={user && !inline ? "bookmark" : "standalone"}
    onRegisterAttachQuote={registerAttachQuote}
    onRegisterQuoteSaved={registerQuoteSaved}
    onJumpToPage={handleJumpToPage}
    onRefresh={onQuotesChanged} onRevealConversation={reveal}
    loadError={quoteError}
    onDock={open && !narrow ? () => {
      setPlacement("inline");
      conversationPanel.current?.focus({ preventScroll: true });
    } : undefined}
  />;

  return (
    <div className="detail-page detail-page--reader" style={{
      "--detail-min-conversation-width": MIN_CONVERSATION_WIDTH + "px",
      "--detail-page-border-image": backgroundUrl ? `url("${backgroundUrl}")` : "none",
    } as CSSProperties}>
      <div className={`detail-split-view-container detail-split-view-container--reading${conversationOnRight ? " detail-split-view-container--conversation-right" : ""}`}>
        <span className="detail-conversation-measure" ref={measure} aria-hidden="true" />
        <div className={`detail-main-content-pane${inline ? "" : " detail-main-content-pane--viewer-only"}`}>
          {user ? (
            <SlidePanel kind="conversation" size="conversation" mode={inline ? "inline" : open ? "open" : "closed"}
              onToggle={() => open ? collapse() : setPlacement("bookmark")}
              onClose={() => setPlacement("collapsed")} panelRef={conversationPanel}>
              {workspace}
            </SlidePanel>
          ) : workspace}
        </div>
        <div className="detail-pdf-viewer-pane">
          {viewerUrl ? (
            <FocusGuide
              appearance={snapshot.preferences.readingGuideAppearance}
              hideControlsUntilHover={snapshot.preferences.hideFocusControlsUntilHover === true}
              toolbarHeight={engine === "pdfjs" ? PDFJS_TOOLBAR_HEIGHT : undefined}
              onAskBand={user && engine === "pdfjs" ? handleAskBand : undefined}
              onSaveBand={user && engine === "pdfjs" ? handleSaveBand : undefined}
              bookmark={
                user && engine === "pdfjs" && onSaveProgressPage && visiblePage &&
                    (!canUsePdfPage || canUsePdfPage(visiblePage, visiblePageCount))
                  ? {
                      page: visiblePage,
                      saved: savedPage === visiblePage,
                      saving: isSavingProgress,
                      onSave: () => onSaveProgressPage(visiblePage, visiblePageCount),
                    }
                  : undefined
              }
            >
              <PdfViewer
                engine={engine}
                key={JSON.stringify([viewerAssociationId, activeJump?.serial])}
                viewerUrl={effectiveViewerUrl ?? viewerUrl}
                blob={viewerBlob}
                savedQuoteAnchors={savedQuoteAnchors}
                bookmarkPages={bookmarkPages}
                onCaptureQuote={user ? handleCaptureQuote : undefined}
                onSaveQuote={user ? handleSaveCapturedQuote : undefined}
                onLookupWord={user ? handleLookupWord : undefined}
                onPageChange={handlePageChange}
                onRegisterDocument={registerDocument}
                onRegisterBandCapture={registerBandCapture}
                onFallbackToBuiltin={handleFallbackToBuiltin}
              />
            </FocusGuide>
          ) : (
            <div className="detail-pdf-placeholder">{emptyViewer}</div>
          )}
        </div>
      </div>
      <ReaderPreviewNavigation.Provider value={{ viewerKey, associationId: viewerAssociationId, source: previewSource, document: previewDocument, seek: seekPreviewPage }}>{children}</ReaderPreviewNavigation.Provider>
    </div>
  );
}
