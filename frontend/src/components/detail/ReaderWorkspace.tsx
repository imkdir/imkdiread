import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useAuth } from "../AuthContext";
import { QuoteConversationWorkspace } from "../QuoteConversationWorkspace";
import { SlidePanel } from "../../ui/panel";
import type { Quote } from "../../types";
import { FocusGuide } from "./FocusGuide";

const MIN_CONVERSATION_WIDTH = 430;
const DICTIONARY_PASTE_PATTERN = /^[\p{L}\p{M}\s]+$/u;

export function ReaderWorkspace({
  workId, title, viewerUrl, emptyViewer, backgroundUrl, quotes, initialQuoteId, initialQuote,
  onQuotesChanged, closeBookInfo, children, quoteError,
}: {
  workId: string;
  title: string;
  viewerUrl?: string | null;
  emptyViewer: ReactNode;
  backgroundUrl?: string | null;
  quotes: Quote[];
  initialQuoteId?: number | null;
  initialQuote?: Quote | null;
  onQuotesChanged: () => void;
  closeBookInfo?: () => void;
  children: ReactNode;
  quoteError?: string;
}) {
  const { user } = useAuth();
  const [narrow, setNarrow] = useState(false);
  const [placement, setPlacement] = useState<"inline" | "collapsed" | "bookmark">("inline");
  const [incomingDraft, setIncomingDraft] = useState<{ token: number; quote: string }>();
  const conversationPanel = useRef<HTMLElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const pdfPane = useRef<HTMLDivElement>(null);
  const inline = !user || (!narrow && placement === "inline");
  const open = Boolean(user) && placement === "bookmark";
  const hasPdf = Boolean(viewerUrl);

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
    const viewer = pdfPane.current;
    if (!probe || !split || !viewer) return;
    const root = document.documentElement.style;
    const update = () => {
      split.style.setProperty("--detail-reader-width", split.getBoundingClientRect().width + "px");
      const rect = viewer.getBoundingClientRect();
      root.setProperty("--reader-viewer-right", window.innerWidth - rect.right + "px");
      root.setProperty("--reader-viewer-top", rect.top + "px");
      root.setProperty("--reader-viewer-height", rect.height + "px");
      setNarrow(probe.getBoundingClientRect().width < MIN_CONVERSATION_WIDTH);
    };
    update();
    const observer = new ResizeObserver(update);
    for (const element of [probe, split, viewer]) observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      for (const name of ["--reader-viewer-right", "--reader-viewer-top", "--reader-viewer-height"]) root.removeProperty(name);
    };
  }, []);

  useEffect(() => {
    if (open) conversationPanel.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    const escape = (event: Event) => {
      if (closeBookInfo) closeBookInfo();
      else if (open) collapse();
      else if (!hasPdf) return;
      event.preventDefault();
    };
    window.addEventListener("app-escape", escape);
    return () => window.removeEventListener("app-escape", escape);
  }, [closeBookInfo, collapse, hasPdf, open]);

  useEffect(() => {
    if (!user) return;
    function paste(event: ClipboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea"))) return;
      const text = event.clipboardData?.getData("text/plain").trim();
      if (event.defaultPrevented || !text) return;
      const quote = text.replace(/-\r?\n/g, "")
        .split(/\r?\n\s*\r?\n/).map((paragraph) => paragraph.replace(/\r?\n/g, " ")).join("\n\n").replace(/ {2,}/g, " ");
      if (DICTIONARY_PASTE_PATTERN.test(quote.replace(/\s+/g, " ").trim())) return;
      event.preventDefault();
      setIncomingDraft((current) => ({ token: (current?.token ?? 0) + 1, quote }));
      reveal();
    }
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [reveal, user]);

  const workspace = <QuoteConversationWorkspace
    key={JSON.stringify([user?.id ?? null, workId, initialQuoteId ?? null, incomingDraft?.token ?? 0])}
    workId={workId} bookTitle={title} quotes={quotes} initialQuoteId={incomingDraft ? null : initialQuoteId}
    initialQuote={incomingDraft ? null : initialQuote}
    incomingDraft={incomingDraft} onRefresh={onQuotesChanged} onRevealConversation={reveal}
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
      <div className={`detail-split-view-container detail-split-view-container--reading${!user && narrow ? " detail-split-view-container--guest-narrow" : ""}`}>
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
        <div className="detail-pdf-viewer-pane" ref={pdfPane}>
          {viewerUrl ? <FocusGuide><iframe title="PDF viewer" src={viewerUrl} width="100%" height="100%" className="detail-pdf-iframe" /></FocusGuide> :
            <div className="detail-pdf-placeholder">{emptyViewer}</div>}
        </div>
      </div>
      {children}
    </div>
  );
}
