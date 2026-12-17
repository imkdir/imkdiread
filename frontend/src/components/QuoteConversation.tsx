import { resolveApiUrl } from "../utils/APIClient";
import { publicImageUrl } from "../utils/publicImageUrl";
import type { QueuedConversationQuote } from "../domain/conversationPresentation";
import { usePersonalLibrary, usePdfDocumentStore } from "./PersonalLibraryContext";
import { QuotePageSourceContext } from "./QuotePageSourceContext";
import { readAttachmentText, pageAttachmentKey, type PageAttachment } from "../services/quotePageContext";
import { normalizedPdfExcerpt } from "../ui/pdf";
import { QuotePageAttachments, QuotePageThumbnail } from "./QuotePageThumbnail";
import { PanelButton, PanelIssue, PanelNavButton, SkeletonBlock, SkeletonLine, SkeletonStatus, usePanelSubmission, useSidebarHeaderSlot } from "../ui/panel";
import { READER_SIDEBAR_HEADER_HEIGHT } from "../ui/panel/sidebarSlot";
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type PointerEventHandler } from "react";
import { ConversationPreferences, type ConversationPreferencePage } from "./ConversationPreferences";
import { PanelHeaderTitle } from "../ui/panel/PanelChrome";
import { useAuth } from "./AuthContext";
import { useSharedQuery } from "../hooks/useSharedQuery";
import { uploadWorkArtwork } from "../services/detailPageService";
import { workConversationsQuery, renameConversation, clearQuoteChat, fetchConversationHistory } from "../services/quoteConversationService";
import { useQuoteConversation } from "../hooks/useQuoteConversation";
import type { ConversationMessage, WorkConversationRecord } from "../types";
import { messageParts } from "../utils/conversationPrompts";
import { quoteTurnKey, type QuoteCitationGroup, type QuoteCitationTarget } from "../ui/conversation";
import { normalizeQuoteText, type AttachQuoteHandler, type QuotePdfSource } from "../utils/quoteText";
import {
  ConversationAssistantMessage,
  ConversationSidebar,
  ConversationBody,
  ConversationComposer,
  ConversationQuoteBrowser,
  ConversationDivider,
  ConversationFailure,
  ConversationContextLimit,
  ConversationHeader,
  ConversationHeaderAction,
  ConversationTitleMenu,
  ConversationMessageEditor,
  ConversationPlaceholder,
  ConversationWorkPlaceholder,
  ConversationScrollPill,
  ConversationSurface,
  type ConversationPresentation,
  ConversationTypingIndicator,
  ConversationUserMessage,
} from "../ui/conversation";

export interface QuoteQueueItem extends QuotePdfSource {
  id: number;
  text: string;
  pageNumber?: number | null;
}

export interface QuoteConversationProps {
  isOpen?: boolean;
  presentation?: ConversationPresentation;
  workId: string;
  logicalWorkId?: string;
  bookTitle?: string;
  bookSubtitle?: string;
  artworkUrl?: string | null;
  quoteQueue?: QuoteQueueItem[];
  selectedQuoteId?: number | null;
  searchTarget?: { messageId: number };
  initialQuoteText?: string;
  initialQuotedTexts?: string[];
  queuedQuotes?: readonly QueuedConversationQuote[];
  onQueuedQuotesAdopted?: (ids: readonly number[]) => void;
  onQueuedQuotesRemoved?: (ids: readonly number[]) => void;
  initialPageAttachments?: PageAttachment[];
  initialPageNumber?: number | null;
  initialPdfSource?: QuotePdfSource;
  forceScrollToBottomOnOpen?: boolean;
  focusComposerOnOpen?: boolean;
  onHeaderPointerDown?: PointerEventHandler<HTMLElement>;
  onDock?: () => void;
  historyOpen?: boolean;
  onHistoryOpenChange?: (open: boolean) => void;
  onQuoteCommitted?: (id: number) => void;
  onOpenQuoteConversation?: (quoteId: number) => void;
  onRegisterAttachQuote?: (
    handler: AttachQuoteHandler | null,
  ) => void;
  readOnly?: boolean;
  onStartNew?: (preserved?: { quotedTexts: string[]; pageNumber: number | null; pageAttachments?: PageAttachment[] } & QuotePdfSource) => void;
}

export function QuoteConversation(props: QuoteConversationProps) {
  const { scope } = useAuth();
  // Object identity of refreshed quote metadata is not a session boundary.
  const quoteId = props.selectedQuoteId ?? null;
  const key = JSON.stringify([scope.generation, props.workId, props.logicalWorkId, quoteId,
    quoteId ? null : props.initialQuoteText ?? "", props.readOnly ?? false]);
  return <QuoteConversationSession key={key} {...props} />;
}

const TranscriptUserMessage = memo(function TranscriptUserMessage({ message, busy, onOpenQuotes, onCopy, onEdit, editing, onReplyNode, sourceQuote, workId }: {
  message: ConversationMessage;
  sourceQuote?: WorkConversationRecord;
  workId: string;
  busy: boolean;
  onOpenQuotes: (texts: string[]) => void;
  onCopy: (content: string) => void;
  onEdit?: () => void;
  editing?: ComponentProps<typeof ConversationUserMessage>["editing"];
  onReplyNode: (id: number, node: HTMLDivElement | null) => void;
}) {
  const copy = useCallback(
    () =>
      onCopy(
        [...(message.quoted_texts ?? []), messageParts(message.content, message.selected_tools ?? []).map(part => typeof part === "string" ? part : `@${part.title}`).join("")]
          .filter(Boolean)
          .join("\n\n"),
      ),
    [message, onCopy],
  );
  const rowRef = useCallback((node: HTMLDivElement | null) => onReplyNode(message.id, node), [message.id, onReplyNode]);
  return <ConversationUserMessage content={message.content} quotedTexts={message.quoted_texts}
    pageAttachments={message.page_attachments?.length || sourceQuote ? <QuotePageAttachments grouped workId={workId} fallbackSources={sourceQuote?.work?.files ? Object.fromEntries(Object.entries(sourceQuote.work.files).map(([filename, url]) => [filename, { url }])) : undefined} pages={message.page_attachments ?? (sourceQuote?.page_number && (sourceQuote.source_pdf || sourceQuote.source_association_id) ? [{ pageNumber: sourceQuote.page_number, sourcePdf: sourceQuote.source_pdf ?? undefined, sourceAssociationId: sourceQuote.source_association_id ?? undefined }] : [])} /> : undefined}
    selectedTools={message.selected_tools} onOpenQuotes={onOpenQuotes} onCopy={copy} busy={busy}
    onEdit={onEdit} editing={editing} rowRef={rowRef} />;
});

function QuoteConversationSession({
  isOpen = true,
  presentation = "standalone",
  workId,
  logicalWorkId,
  bookTitle,
  bookSubtitle,
  artworkUrl,
  quoteQueue,
  selectedQuoteId,
  searchTarget,
  initialQuoteText = "",
  initialQuotedTexts,
  queuedQuotes,
  onQueuedQuotesAdopted,
  onQueuedQuotesRemoved,
  initialPageAttachments,
  initialPageNumber = null,
  initialPdfSource,
  forceScrollToBottomOnOpen = true,
  focusComposerOnOpen = false,
  onHeaderPointerDown,
  onDock,
  historyOpen = false,
  onHistoryOpenChange,
  onQuoteCommitted,
  onOpenQuoteConversation,
  onRegisterAttachQuote,
  readOnly = false,
  onStartNew,
}: QuoteConversationProps) {
  const pageSources = useContext(QuotePageSourceContext);
  const { library, snapshot } = usePersonalLibrary();
  const pdfStore = usePdfDocumentStore();
  // One extraction per source/page per source generation, shared across response quotations.
  const pageTexts = useRef(new Map<string, Promise<string>>());
  useEffect(() => {
    pageTexts.current.clear();
  }, [pageSources, library, pdfStore, workId, snapshot]);
  const [browsedQuotes, setBrowsedQuotes] = useState<string[] | null>(null);
  const [citationTarget, setCitationTarget] = useState<QuoteCitationTarget | null>(null);
  const quoteTrigger = useRef<HTMLElement | null>(null);
  const openQuotes = useCallback((texts: string[]) => {
    quoteTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setCitationTarget(null);
    setBrowsedQuotes(texts);
  }, []);
  const openCitation = useCallback((target: QuoteCitationTarget, trigger: HTMLElement) => {
    quoteTrigger.current = trigger;
    pageSources.clearHighlight?.();
    setCitationTarget(target);
    setBrowsedQuotes(target.texts);
  }, [pageSources]);
  const closeQuotes = useCallback(() => {
    setCitationTarget(null);
    setBrowsedQuotes(null);
    requestAnimationFrame(() => quoteTrigger.current?.focus({ preventScroll: true }));
  }, []);
  const headerSlot = useSidebarHeaderSlot()?.target;
  const conv = useQuoteConversation({
    headerInset: headerSlot ? READER_SIDEBAR_HEADER_HEIGHT : undefined,
    isOpen,
    workId,
    logicalWorkId,
    selectedQuoteId,
    searchTarget,
    initialQuoteText,
    initialQuotedTexts,
    queuedQuotes,
    onQueuedQuotesAdopted,
    onQueuedQuotesRemoved,
    initialPageAttachments,
    initialPageNumber,
    initialPdfSource,
    forceScrollToBottomOnOpen,
    readOnly,
    standaloneHistory: !readOnly,
    onQuoteCommitted,
    onRegisterAttachQuote,
  });

  // Optional host entry affordance. Focus once when the native composer is
  // actually ready, not on every model or transcript update.
  const wantsComposerFocus = useRef(false);
  useEffect(() => { wantsComposerFocus.current = isOpen && focusComposerOnOpen; }, [isOpen, focusComposerOnOpen]);
  useEffect(() => {
    if (!wantsComposerFocus.current || !isOpen || conv.isLoadingHistory || conv.isLoadingModels || conv.modelLoadError || conv.isSending || conv.historyError || conv.failedTurn?.request.requestId) return;
    const input = conv.refs.composerRef.current;
    if (!input?.isContentEditable) return;
    // Do not steal focus back after a user has entered another conversation control.
    if (document.activeElement !== document.body && document.activeElement?.closest(".conv-surface")) {
      wantsComposerFocus.current = false;
      return;
    }
    wantsComposerFocus.current = false;
    input.focus({ preventScroll: true });
  }, [isOpen, conv.isLoadingHistory, conv.isLoadingModels, conv.modelLoadError, conv.isSending, conv.historyError, conv.failedTurn, conv.refs.composerRef]);

  // Only supply evidence that preceded the reply. Gemini numbers user turns,
  // including turns with no cards; model notices are not reader turns.
  const citationGroupsByReply = useMemo(() => {
    const result = new Map<number, readonly QuoteCitationGroup[]>();
    let groups: QuoteCitationGroup[] = [];
    let turn = 0;
    const saved = conv.activeQuoteText;
    const firstCards = conv.messages.find(entry => entry.role === "user")?.quoted_texts ?? [];
    if (saved && !firstCards.some(text => text.trim() === saved)) groups = [{ turn: 0, key: "saved", texts: [saved] }];
    for (const entry of conv.messages) {
      if (entry.role === "user") {
        turn++;
        if (entry.quoted_texts?.length) groups = [...groups, { turn, key: quoteTurnKey(entry, turn), texts: entry.quoted_texts }];
      } else if (entry.role === "assistant") result.set(entry.id, groups);
    }
    return result;
  }, [conv.messages, conv.activeQuoteText]);

  const pageGroupsByReply = useMemo(() => {
    const result = new Map<number, PageAttachment[]>();
    let pages: PageAttachment[] = [];
    for (const entry of conv.messages) {
      if (entry.role === "user") {
        const merged = new Map(pages.map(ref => [pageAttachmentKey(ref), ref]));
        for (const ref of entry.page_attachments ?? []) merged.set(pageAttachmentKey(ref), ref);
        pages = [...merged.values()];
      } else if (entry.role === "assistant") result.set(entry.id, pages);
    }
    return result;
  }, [conv.messages]);
  const resolvePageExcerpt = useCallback(async (replyId: number, excerpt: string) => {
    const needle = normalizedPdfExcerpt(excerpt);
    if (!pageSources.openPage || needle.length < 3) return undefined;
    // An explicit quote card remains authoritative, even when its excerpt is ambiguous.
    if (citationGroupsByReply.get(replyId)?.some(group => group.texts.some(text =>
      normalizedPdfExcerpt(text).includes(needle)))) return undefined;
    const pages = pageGroupsByReply.get(replyId) ?? [];
    const matched: PageAttachment[] = [];
    for (const ref of pages) {
      const key = pageAttachmentKey(ref);
      let task = pageTexts.current.get(key);
      if (!task) {
        task = readAttachmentText(ref, workId, library, pdfStore, pageSources.current, pageSources.hosted).then(normalizedPdfExcerpt).catch(() => "");
        pageTexts.current.set(key, task);
      }
      const text = await task;
      const index = text.indexOf(needle);
      if (index >= 0) {
        if (text.indexOf(needle, index + 1) >= 0) return undefined;
        matched.push(ref);
      }
      if (matched.length > 1) return undefined;
    }
    return matched[0];
  }, [pageSources, citationGroupsByReply, pageGroupsByReply, workId, library, pdfStore]);
  const openPageExcerpt = useCallback((ref: PageAttachment, excerpt: string) => {
    setBrowsedQuotes(null);
    setCitationTarget(null);
    pageSources.openPage?.(ref, excerpt);
  }, [pageSources]);
  // Use the same normalization as PDF capture for comparison only. Preserve the original text.
  const selectedQuotes = new Set(conv.quotedTexts.map(normalizeQuoteText));
  // Only the canonical quote has a durable source reference. Never guess the
  // source page of another historical card from its text or the open reader.
  const firstUserMessage = conv.messages.find(entry => entry.role === "user");
  const sourceQuote = conv.activeQuote?.page_number && firstUserMessage?.quoted_texts?.[0]?.trim() === conv.activeQuote.quote.trim() &&
    (!conv.activeQuote.source_association_id || conv.isViewerConversationOwner) ? conv.activeQuote : undefined;
  const fallbackEntry: QuoteQueueItem[] = conv.activeQuoteText
    ? [{
        id: conv.activeQuote?.id ?? 0,
        text: conv.activeQuoteText,
        pageNumber: conv.activeQuote?.page_number,
        sourcePdf: conv.activeQuote?.source_pdf ?? undefined,
        sourceAssociationId: conv.activeQuote?.source_association_id ?? undefined,
      }]
    : [];
  const emptyChatEntry = (quoteQueue ?? fallbackEntry).find((item) => !selectedQuotes.has(normalizeQuoteText(item.text)));
  const { scope, user } = useAuth();
  const historyOwner = isOpen && historyOpen && user?.id && onOpenQuoteConversation ? workConversationsQuery(scope, workId) : undefined;
  const history = useSharedQuery(historyOwner, Boolean(historyOwner));
  // An unrequested list is not a successful empty list. Only a validated []
  // can produce the empty state, while a failure retains its own retry path.
  const historyLoading = history.loading || (history.data === undefined && history.error === undefined);
  const historyLoadError = history.error === undefined ? undefined
    : history.error instanceof Error && history.error.name === "TimeoutError"
      ? "Loading conversations timed out."
      : "Couldn’t load conversations.";
  const [sidebarPage, setSidebarPage] = useState<ConversationPreferencePage | null>(null);
  const historyAvailable = Boolean(historyOwner);
  const preferencePage = historyAvailable ? sidebarPage : null;
  // Closing the history or the conversation discards its local navigation stack.
  useEffect(() => { if (!historyAvailable) setSidebarPage(null); }, [historyAvailable]);
  useLayoutEffect(() => {
    if (!preferencePage) return;
    const header = headerSlot?.querySelector(".conv-header") ?? conv.refs.headerRef.current;
    header?.querySelector<HTMLElement>(".conv-preferences-back")?.focus({ preventScroll: true });
  }, [preferencePage, headerSlot, conv.refs.headerRef]);
  function backFromPreferences() {
    setSidebarPage(page => page === "root" ? null : page ? "root" : null);
  }
  const preferenceTitle = preferencePage ? {
    root: "Preferences", accent: "Accent Color", key: "Bring Your Own Key", default: "Default Model",
  }[preferencePage] : null;
  const activeId = conv.activeQuote?.id;
  const isNewConversation = !selectedQuoteId && !activeId;
  const { saving: artworkPending, beginSaving: beginArtworkUpload, endSaving: endArtworkUpload } = usePanelSubmission();
  const [artworkError, setArtworkError] = useState("");
  const artworkUpload = isNewConversation && !readOnly && user?.role === "admin" && artworkUrl !== undefined ? {
    pending: artworkPending,
    error: artworkError,
    async onSelect(file: File) {
      if (!beginArtworkUpload()) return;
      setArtworkError("");
      try {
        await uploadWorkArtwork(logicalWorkId ?? workId, file, artworkUrl);
      } catch (error) {
        setArtworkError(error instanceof Error ? error.message : "Couldn’t upload artwork.");
      } finally {
        endArtworkUpload();
      }
    },
  } : undefined;
  const showArtwork = isNewConversation && Boolean(artworkUrl);
  const workPlaceholder = bookTitle && <ConversationWorkPlaceholder title={bookTitle} subtitle={bookSubtitle}
    artworkUrl={showArtwork && artworkUrl ? publicImageUrl(artworkUrl, "work-artwork", "thumbnail") ?? resolveApiUrl(artworkUrl) : undefined} upload={artworkUpload} />;
  const artworkAlongsideQuote = Boolean(emptyChatEntry && (showArtwork || artworkUpload));
  const [historyArmed, setHistoryArmed] = useState<number | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const historyOperation = useRef(false);
  const [titleOverride, setTitleOverride] = useState<{ id: number; title: string; previousRows: typeof history.data }>();
  const currentTitle = titleOverride && titleOverride.id === activeId ? titleOverride.title : history.data?.find(row => row.id === activeId)?.title ?? conv.activeQuote?.conversation_title ?? "New conversation";
  useEffect(() => {
    if (titleOverride && history.data && history.data !== titleOverride.previousRows && !history.loading) setTitleOverride(undefined);
  }, [history.data, history.loading, titleOverride]);
  const historyRows = useMemo(() => {
    const rows = history.data ?? [];
    return titleOverride ? rows.map(row => titleOverride.id === row.id ? { ...row, title: titleOverride.title } : row) : rows;
  }, [history.data, titleOverride]);
  const [titleDraft, setTitleDraft] = useState<{ value: string; expected: string } | null>(null);
  const busy = conv.isSending || Boolean(conv.failedTurn) || historyBusy || conv.isLoadingHistory;
  useEffect(() => { if (historyArmed === null) return; const timer = window.setTimeout(() => setHistoryArmed(null), 3500); return () => clearTimeout(timer); }, [historyArmed]);
  useEffect(() => { if (!isOpen) { setHistoryArmed(null); setTitleDraft(null); } }, [isOpen]);
  async function runHistoryOperation(operation: () => Promise<void>) {
    if (busy || historyOperation.current) return;
    historyOperation.current = true; setHistoryBusy(true);
    try { await operation(); } catch (error) { if (!scope.signal.aborted) conv.setActionError(error instanceof Error ? error.message : "Couldn’t change conversation."); }
    finally { historyOperation.current = false; if (!scope.signal.aborted) setHistoryBusy(false); }
  }
  function saveTitle() {
    if (!activeId || !titleDraft?.value.trim()) return;
    const next = titleDraft.value.trim();
    const expected = titleDraft.expected;
    void runHistoryOperation(async () => {
      const title = await renameConversation(activeId, next, expected);
      if (scope.signal.aborted) return;
      conv.adoptConversationTitle(activeId, title);
      setTitleOverride({ id: activeId, title, previousRows: history.data }); setTitleDraft(null);
    });
  }
  function removeHistory(id: number) {
    if (historyArmed !== id) { setHistoryArmed(id); return; }
    setHistoryArmed(null);
    void runHistoryOperation(async () => {
      if (id === activeId) { if (await conv.deleteChat()) onStartNew?.(); }
      else await clearQuoteChat(id, scope.signal);
    });
  }
  function shareHistory(id: number) {
    void runHistoryOperation(async () => {
      const data = await fetchConversationHistory(id, scope.signal);
      scope.signal.throwIfAborted();
      const title = data.quote.conversation_title || "Conversation";
      const text = [`# ${title}`, ...data.conversations.filter(entry => entry.role !== "meta").map(entry => `## ${entry.role === "user" ? "Reader" : "Assistant"}\n\n${[...(entry.quoted_texts ?? []).map(quote => `> ${quote.replace(/\n/g, "\n> ")}`), entry.content].join("\n\n")}`)].join("\n\n");
      if (navigator.share) {
        try { await navigator.share({ title, text }); return; }
        catch (error) { if (error instanceof DOMException && error.name === "AbortError") return; }
      }
      scope.signal.throwIfAborted();
      if (navigator.clipboard?.writeText) { try { await navigator.clipboard.writeText(text); return; } catch { /* export if clipboard is unavailable */ } }
      const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
      const link = document.createElement("a"); link.href = url; link.download = "conversation.md"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  const issueMessage = conv.actionError || conv.error || conv.historyError || conv.modelLoadError || conv.toolLoadError;
  return (
    <ConversationSurface className={isOpen && historyOpen && historyOwner ? "conv-surface--history" : undefined} presentation={presentation} onClick={() => conv.setThinkingExpanded(false)}>
      {issueMessage && <PanelIssue
        key={issueMessage}
        message={issueMessage}
        topInset={conv.bodyInsets.headerHeight + 8}
        onDismiss={conv.actionError ? () => conv.setActionError(null) : conv.error ? () => conv.setError(null) : undefined}
        dismissible={Boolean(conv.actionError || conv.error)}
        action={!conv.actionError && !conv.error && (conv.historyError
          ? <button type="button" disabled={conv.isSending || conv.isLoadingHistory} onClick={conv.reloadHistory}>Reload conversation</button>
          : conv.modelLoadError
            ? <button type="button" onClick={conv.reloadModels}>Reload models</button>
            : <button type="button" onClick={conv.reloadTools}>Reload tools</button>)} />}
      {isOpen && historyOpen && historyOwner && <ConversationSidebar topInset={headerSlot ? 0 : conv.bodyInsets.headerHeight} preferences={preferencePage ? <ConversationPreferences page={preferencePage} onSelect={setSidebarPage} /> : undefined} onOpenPreferences={() => setSidebarPage("root")} onBack={backFromPreferences} rows={historyRows} activeId={activeId} loading={historyLoading} error={historyLoadError} busy={busy} armedId={historyArmed} onOpen={id => { if (!busy) onOpenQuoteConversation?.(id); }} onDelete={removeHistory} onShare={shareHistory} onRetry={() => void historyOwner.refresh()} onClose={() => onHistoryOpenChange?.(false)} />}
      <ConversationHeader
        headerRef={conv.refs.headerRef}
        onPointerDown={onHeaderPointerDown}
        leading={preferencePage ? <PanelNavButton direction="back" className="conv-preferences-back"
          aria-label={preferencePage === "root" ? "Back to Conversations" : "Back to Conversation Preferences"}
          onClick={backFromPreferences} onKeyDown={event => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault(); event.stopPropagation(); backFromPreferences();
            }
          }} /> : conv.isViewerConversationOwner && onHistoryOpenChange ? <PanelButton variant="icon" className="conv-history-toggle" icon="sidebar" aria-label="Conversation history" aria-expanded={historyOpen} onClick={() => onHistoryOpenChange(!historyOpen)} /> : undefined}
        title={preferenceTitle ? <PanelHeaderTitle>{preferenceTitle}</PanelHeaderTitle> : <div className="conv-title" onPointerDown={event => { if (titleDraft !== null) event.stopPropagation(); }}>{titleDraft !== null ? <><input autoFocus maxLength={160} aria-label="Conversation title" value={titleDraft.value} onChange={event => { const value = event.target.value; setTitleDraft(current => current && ({ ...current, value })); }} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setTitleDraft(null); } else if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); saveTitle(); } }} /><PanelButton variant="icon" icon="check" aria-label="Save title" disabled={busy || !titleDraft.value.trim()} onClick={saveTitle}/></> : <ConversationTitleMenu key={activeId ?? "new"} title={currentTitle} disabled={!activeId || busy || readOnly || !conv.isViewerConversationOwner} armed={historyArmed === activeId} onRename={() => setTitleDraft({ value: currentTitle, expected: currentTitle })} onShare={() => { if (activeId) shareHistory(activeId); }} onDelete={() => { if (activeId) removeHistory(activeId); }} />}</div>}
        trailing={preferencePage ? undefined : (
          <>
            {onDock ? (
              <ConversationHeaderAction
                icon="arrow-left"
                label="Dock beside PDF"
                title="Dock"
                onClick={onDock}
              />
            ) : null}
            {!readOnly && onStartNew ? (
              <ConversationHeaderAction
                icon="message-shine"
                label="New conversation"
                title="New"
                disabled={
                  (!conv.hasConversationId && !conv.activeQuote?.id) || busy
                }
                onClick={() =>
                  onStartNew({
                    quotedTexts: conv.quotedTexts,
                    pageAttachments: conv.pageAttachments,
                    ...conv.getPendingQuoteLocation(),
                  })
                }
              />
            ) : null}
          </>
        )}
      />

      {conv.editingQuoteIndex !== null ? (
        <div
          className="conv-quote-editor-stage"
          style={{
            top: `${conv.bodyInsets.headerHeight}px`,
            bottom: `${conv.bodyInsets.composerHeight}px`,
          }}
        >
          <div className="conv-quote-editor">
            <ConversationMessageEditor
              key={conv.editingQuoteIndex}
              value={conv.editingQuoteDraft}
              onChange={conv.setEditingQuoteDraft}
              onCancel={conv.handleCancelEditingQuote}
              onSave={conv.handleSaveEditingQuote}
              label={`Edit quoted text ${conv.editingQuoteIndex + 1}`}
              saveLabel="Save"
              busy={conv.isSending}
              constrainToContainer
              saveDisabled={
                !conv.editingQuoteDraft.trim() ||
                conv.editingQuoteDraft.trim() ===
                  (conv.quotedTexts[conv.editingQuoteIndex]?.trim() ?? "")
              }
            />
          </div>
        </div>
      ) : (
        <ConversationBody
          bodyRef={conv.refs.bodyRef}
          topInset={conv.bodyInsets.top}
          bottomInset={conv.bodyInsets.bottom}
          onScroll={conv.handleBodyScroll}
          obscured={Boolean(browsedQuotes)}
        >
          {!conv.activeQuote?.id && conv.hasConversationId && <div className="conv-temporary-label">Temporary chat · Not saved</div>}
          {conv.isLoadingHistory && !conv.messages.length ? (
            <>
              <SkeletonStatus label="Loading conversation" />
              {Array.from({ length: 2 }, (_, i) => <div key={i} aria-hidden="true">
                <div className="conv-msg conv-msg--user conv-msg--skeleton">
                  <div className="conv-msg__bubble"><div className="conv-msg__text"><SkeletonLine /><SkeletonLine width="65%" /></div></div>
                  <div className="conv-msg__hover-actions"><span className="conv-msg__hover-btn"><SkeletonBlock width="var(--conv-message-action-icon-size)" height="var(--conv-message-action-icon-size)" /></span></div>
                </div>
                <div className="conv-msg conv-msg--assistant conv-msg--copyable conv-msg--skeleton">
                  <div className="conv-msg__bubble"><div className="conv-msg__text"><SkeletonLine /><SkeletonLine width="92%" /><SkeletonLine width="85%" /><SkeletonLine width="57%" /></div></div>
                  <span className="conv-msg__copy-btn"><SkeletonBlock width="var(--conv-message-action-icon-size)" height="var(--conv-message-action-icon-size)" /></span>
                </div>
              </div>)}
            </>
          ) : (
            <>
              {conv.messages.map((message) => {
                if (message.role === "meta") {
                  return (
                    <ConversationDivider
                      key={message.id}
                      title={message.content}
                      message={message.meta_detail}
                    />
                  );
                }

                if (message.role === "assistant") {
                  return (
                    <ConversationAssistantMessage
                      key={message.id}
                      message={message}
                      savedPrompts={conv.savedPrompts}
                      toolActions={conv.toolActions}
                      onCopy={conv.handleCopyMessage}
                      onReplyNode={conv.setReplyRef}
                      citationGroups={citationGroupsByReply.get(message.id)}
                      onOpenCitation={openCitation}
                      resolvePageExcerpt={pageGroupsByReply.get(message.id)?.length ? resolvePageExcerpt : undefined}
                      onOpenPageExcerpt={openPageExcerpt}
                      onSelectCitation={pageSources.clearHighlight}
                    />
                  );
                }

                const isLatestEditableUser =
                  conv.isViewerConversationOwner &&
                  message.role === "user" &&
                  message.id === conv.latestUserMessageId;
                const isEditingLatestUser =
                  isLatestEditableUser && conv.editingMessageId === message.id;

                return (
                  <TranscriptUserMessage
                    key={message.id}
                    message={message}
                    workId={workId}
                    sourceQuote={message.id === firstUserMessage?.id ? sourceQuote : undefined}
                    onReplyNode={conv.setReplyRef}
                    onOpenQuotes={openQuotes}
                    busy={conv.isSending}
                    onCopy={conv.handleCopyMessage}
                    onEdit={
                      isLatestEditableUser && !conv.historyError && !conv.pendingUserMessage && !conv.failedTurn
                        ? conv.handleStartEditingLatestMessage
                        : undefined
                    }
                    editing={
                      isEditingLatestUser
                        ? {
                            value: conv.editingDraft,
                            onChange: conv.setEditingDraft,
                            onCancel: conv.handleCancelEditingLatestMessage,
                            onSave: () => void conv.handleDoneEditingLatestMessage(),
                            saveDisabled:
                              (!conv.editingDraft.trim() &&
                                !message.selected_tools?.length) ||
                              conv.isEditingMessageUnchanged,
                          }
                        : undefined
                    }
                  />
                );
              })}

              {conv.pendingUserMessage ? (
                <ConversationUserMessage
                  content={conv.pendingUserMessage.userMessage}
                  quotedTexts={conv.pendingUserMessage.quotedTexts}
                  pageAttachments={<QuotePageAttachments grouped workId={workId} pages={conv.pendingUserMessage.pageAttachments} />}
                  selectedTools={conv.pendingUserMessage.selectedTools}
                  onOpenQuotes={openQuotes}
                />
              ) : null}

              {conv.isSending ? <ConversationTypingIndicator stage={conv.requestProgress} /> : null}

              {!conv.isSending && conv.failedTurn ? (
                <>
                  {(conv.failedTurn.replaceLatestTurn || (conv.failedTurn.request.requestId && conv.failedTurn.selectedTools?.length && !conv.composer.some(part => typeof part === "number"))) ? (
                    <ConversationUserMessage
                      content={conv.failedTurn.userMessage}
                      quotedTexts={conv.failedTurn.quotedTexts}
                      pageAttachments={<QuotePageAttachments grouped workId={workId} pages={conv.failedTurn.pageAttachments} />}
                      selectedTools={conv.failedTurn.selectedTools}
                      onOpenQuotes={openQuotes}
                    />
                  ) : null}
                  <ConversationFailure
                    issue={conv.failedTurn.issue}
                    disabled={!conv.failedTurn.receiptOnly && (conv.isLoadingHistory || conv.isLoadingModels || Boolean(conv.modelLoadError) || Boolean(conv.historyError) || Boolean(conv.failedTurn.request.requestId && !conv.supportsRequestRecovery))}
                    receiptId={conv.failedTurn.request.requestId}
                    onDismiss={conv.dismissFailedTurn}
                    onRetry={() => void conv.handleRetryFailedTurn()}
                  />
                </>
              ) : null}

              {!conv.isSending && conv.contextLimit && !conv.historyError ? (
                <ConversationContextLimit onStartNew={conv.isViewerConversationOwner && onStartNew ? () => onStartNew({ quotedTexts: conv.quotedTexts, pageAttachments: conv.pageAttachments, ...conv.getPendingQuoteLocation() }) : undefined} />
              ) : null}

              {!conv.historyError && !conv.messages.length && !conv.pendingUserMessage && !conv.failedTurn && !conv.contextLimit ? (
                <ConversationPlaceholder
                  fill
                  quote={emptyChatEntry?.text}
                  actionLabel={
                    conv.isViewerConversationOwner
                      ? conv.quotedTexts.length
                        ? "Add to conversation"
                        : "Start a conversation"
                      : undefined
                  }
                  onAction={() => {
                    if (!emptyChatEntry) return;
                    if (conv.attachQuotedText({ quote: emptyChatEntry.text, pageNumber: emptyChatEntry.pageNumber,
                      sourcePdf: emptyChatEntry.sourcePdf, sourceAssociationId: emptyChatEntry.sourceAssociationId })) {
                      conv.refs.composerRef.current?.focus();
                    }
                  }}
                  intro={artworkAlongsideQuote ? workPlaceholder : undefined}
                  fallback={workPlaceholder}
                />
              ) : null}
            </>
          )}
        </ConversationBody>
      )}

      {browsedQuotes && conv.editingQuoteIndex === null && <ConversationQuoteBrowser texts={browsedQuotes} citation={citationTarget} onClose={closeQuotes} top={conv.bodyInsets.headerHeight} bottom={conv.bodyInsets.composerHeight} />}

      {conv.showScrollToBottom && !browsedQuotes && conv.editingQuoteIndex === null ? (
        <ConversationScrollPill
          bottomOffset={Math.max(conv.bodyInsets.bottom - 16, 96)}
          onClick={conv.jumpToLatest}
        />
      ) : null}

      {conv.isViewerConversationOwner ? (
        <ConversationComposer
          active={isOpen}
          areaRef={conv.refs.composerAreaRef}
          inputRef={conv.refs.composerRef}
          value={conv.composer}
          texts={conv.quotedTexts}
          attachments={conv.orderedAttachments}
          renderPageAttachment={ref => <QuotePageThumbnail workId={workId} reference={ref} onRemove={conv.isSending || conv.failedTurn?.request.requestId ? undefined : () => conv.removePageAttachment(ref)} />}
          onCapturePages={conv.captureVisiblePages}
          onPageCaptureHistory={conv.setPageCaptureUndone}
          expanded={conv.areQuotedTextsExpanded}
          onToggle={conv.toggleQuotedTexts}
          editingQuoteIndex={conv.editingQuoteIndex}
          onEditQuote={index => { setBrowsedQuotes(null); conv.handleStartEditingQuote(index); }}
          onRemove={conv.handleRemoveQuotedText}
          onChange={(value) => {
            if (conv.failedTurn?.request.requestId) return;
            conv.setComposer(value);
            conv.setError(null);
            conv.dismissFailedTurn();
          }}
          placeholder={conv.savedPrompts.length || conv.captureVisiblePages ? "Type @ for tools, or ask anything…" : "Ask anything…"}
          sending={conv.isSending}
          saving={conv.isLoadingModels || Boolean(conv.modelLoadError) || conv.isLoadingHistory || Boolean(conv.historyError) || Boolean(conv.failedTurn?.request.requestId)}
          thinkingExpanded={conv.thinkingExpanded}
          onThinkingExpandedChange={conv.setThinkingExpanded}
          tools={conv.savedPrompts}
          levels={conv.supportedThinking}
          thinking={conv.currentThinking}
          onThinkingChange={conv.setThinkingLevel}
          onSend={() => { setBrowsedQuotes(null); void conv.handleSend(); }}
        />
      ) : null}
    </ConversationSurface>
  );
}
