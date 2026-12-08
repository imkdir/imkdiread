import { QuotePageThumbnail } from "./QuotePageThumbnail";
import { SkeletonBlock, SkeletonLine, SkeletonStatus } from "../ui/panel";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { useAuth } from "./AuthContext";
import type { QuoteShareOrigin } from "./CachedQuotePreview";
import type { QuoteShareDestination } from "./quoteShareTransition";
import { QuoteSharePreviewDialog } from "./QuoteSharePreviewDialog";
import { useQuoteConversation } from "../hooks/useQuoteConversation";
import { isPersonalWorkId } from "../services/personalCatalogue";
import type { ConversationMessage, Quote } from "../types";
import { messageParts } from "../utils/conversationPrompts";
import { quoteTurnKey, type QuoteCitationGroup, type QuoteCitationTarget } from "../ui/conversation/quoteCitations";
import { normalizeQuoteText, type AttachQuoteHandler, type QuotePdfSource } from "../utils/quoteText";
import {
  ConversationAssistantMessage,
  ConversationBody,
  ConversationComposer,
  ConversationQuoteBrowser,
  ConversationDivider,
  ConversationFailure,
  ConversationContextLimit,
  ConversationHeader,
  ConversationHeaderAction,
  ConversationMessageEditor,
  ConversationModelSelect,
  ConversationPlaceholder,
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
  hasConversation: boolean;
}

export interface QuoteConversationProps {
  isOpen?: boolean;
  presentation?: ConversationPresentation;
  workId: string;
  logicalWorkId?: string;
  bookTitle?: string;
  bookSubtitle?: string;
  quoteQueue?: QuoteQueueItem[];
  quote?: Quote | null;
  selectedQuoteId?: number | null;
  initialQuoteText?: string;
  initialQuotedTexts?: string[];
  initialPageNumber?: number | null;
  initialPdfSource?: QuotePdfSource;
  forceScrollToBottomOnOpen?: boolean;
  onDock?: () => void;
  onRefresh?: () => void;
  onShareDestination?: QuoteShareDestination;
  getShareOrigin?: (id: number) => QuoteShareOrigin | undefined;
  onQuoteCommitted?: (id: number) => void;
  onOpenQuoteConversation?: (quoteId: number) => void;
  onRegisterAttachQuote?: (
    handler: AttachQuoteHandler | null,
  ) => void;
  readOnly?: boolean;
  onStartNew?: (preserved?: { quotedTexts: string[]; pageNumber: number | null } & QuotePdfSource) => void;
}

export function QuoteConversation(props: QuoteConversationProps) {
  const { user } = useAuth();
  // Object identity of refreshed quote metadata is not a session boundary.
  const quoteId = props.selectedQuoteId ?? props.quote?.id ?? null;
  const key = JSON.stringify([user?.id, props.workId, quoteId,
    quoteId ? null : props.initialQuoteText ?? "", props.isOpen ?? true, props.readOnly ?? false]);
  return <QuoteConversationSession key={key} {...props} />;
}

const TranscriptUserMessage = memo(function TranscriptUserMessage({ message, busy, onOpenQuotes, onCopy, onEdit, editing, onReplyNode, sourceQuote, workId }: {
  message: ConversationMessage;
  sourceQuote?: Quote;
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
    quoteThumbnail={sourceQuote ? <QuotePageThumbnail quote={sourceQuote} workId={workId} /> : undefined}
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
  quoteQueue,
  quote,
  selectedQuoteId,
  initialQuoteText = "",
  initialQuotedTexts,
  initialPageNumber = null,
  initialPdfSource,
  forceScrollToBottomOnOpen = true,
  onDock,
  onRefresh,
  onShareDestination,
  getShareOrigin,
  onQuoteCommitted,
  onOpenQuoteConversation,
  onRegisterAttachQuote,
  readOnly = false,
  onStartNew,
}: QuoteConversationProps) {
  const [deleteArmed, setDeleteArmed] = useState(false);
  useEffect(() => { if (!deleteArmed) return; const timer = window.setTimeout(() => setDeleteArmed(false), 3500); return () => window.clearTimeout(timer); }, [deleteArmed]);
  const [shareQuote, setShareQuote] = useState<{ id: number; origin?: QuoteShareOrigin } | null>(null);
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
    setCitationTarget(target);
    setBrowsedQuotes(target.texts);
  }, []);
  const closeQuotes = useCallback(() => {
    setCitationTarget(null);
    setBrowsedQuotes(null);
    requestAnimationFrame(() => quoteTrigger.current?.focus({ preventScroll: true }));
  }, []);
  const conv = useQuoteConversation({
    isOpen,
    workId,
    logicalWorkId,
    quote,
    selectedQuoteId,
    initialQuoteText,
    initialQuotedTexts,
    initialPageNumber,
    initialPdfSource,
    forceScrollToBottomOnOpen,
    readOnly,
    onRefresh,
    onQuoteCommitted,
    onRegisterAttachQuote,
  });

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
        hasConversation: Boolean(conv.activeQuote?.has_conversation || conv.activeQuote?.explanation),
      }]
    : [];
  const emptyChatEntry = (quoteQueue ?? fallbackEntry).find((item) => !selectedQuotes.has(normalizeQuoteText(item.text)));
  const canResume = Boolean(
    conv.quotedTexts.length === 0 &&
    emptyChatEntry?.hasConversation &&
    emptyChatEntry.id &&
    onOpenQuoteConversation,
  );

  return (
    <ConversationSurface presentation={presentation} onClick={() => conv.setThinkingExpanded(false)}>
      <ConversationHeader
        headerRef={conv.refs.headerRef}
        leading={
          conv.isViewerConversationOwner ? (
            <ConversationModelSelect
              value={conv.selectedModel}
              options={conv.modelOptions}
              loading={conv.isLoadingModels}
              loadingLabel={conv.selectedModelOption?.label}
              disabled={conv.isSending}
              onChange={conv.handleModelSelectionChange}
            />
          ) : null
        }
        trailing={
          <>
            {onDock ? (
              <ConversationHeaderAction
                icon="arrow-left"
                label="Dock beside PDF"
                title="Dock"
                onClick={onDock}
              />
            ) : null}
            {conv.isViewerConversationOwner ? (
              <>
                <ConversationHeaderAction icon={deleteArmed ? "trash-confirm" : "trash"} label={deleteArmed ? "Confirm delete conversation" : "Delete conversation"} title={deleteArmed ? "Delete?" : "Delete"} danger={deleteArmed}
                  disabled={conv.isSending || conv.isLoadingHistory || Boolean(conv.failedTurn) || !conv.activeQuote?.id || !conv.messages.length}
                  onClick={() => { if (!deleteArmed) setDeleteArmed(true); else { setDeleteArmed(false); void conv.deleteChat(); } }} />
                {!isPersonalWorkId(conv.activeQuote?.work_id ?? workId) && (
                  <ConversationHeaderAction
                    icon="share"
                    label="Share quote"
                    title="Share"
                    disabled={!conv.canShareQuote}
                    onClick={() => { const id = conv.activeQuote?.id; if (id) setShareQuote({ id, origin: getShareOrigin?.(id) }); }}
                  />
                )}
              </>
            ) : null}
            {!readOnly && onStartNew ? (
              <ConversationHeaderAction
                icon="message-shine"
                label="New conversation"
                title="New"
                disabled={
                  (!conv.hasConversationId && !conv.activeQuote?.id) || conv.isSending
                }
                onClick={() =>
                  onStartNew({
                    quotedTexts: conv.quotedTexts,
                    ...conv.getPendingQuoteLocation(),
                  })
                }
              />
            ) : null}
          </>
        }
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
          {conv.actionError && <p role="alert" className="conv-composer__error">
            {conv.actionError}{" "}<button type="button" onClick={() => conv.setActionError(null)}>Dismiss</button>
          </p>}
          {conv.toolLoadError && <p role="alert" className="conv-composer__error">
            {conv.toolLoadError}{" "}<button type="button" onClick={conv.reloadTools}>Reload tools</button>
          </p>}
          {conv.historyError && <p role="alert" className="conv-composer__error">
            {conv.historyError}{" "}<button type="button" disabled={conv.isSending || conv.isLoadingHistory} onClick={conv.reloadHistory}>Reload conversation</button>
          </p>}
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
                      selectedTools={conv.failedTurn.selectedTools}
                      onOpenQuotes={openQuotes}
                    />
                  ) : null}
                  <ConversationFailure
                    issue={conv.failedTurn.issue}
                    disabled={conv.isLoadingHistory || Boolean(conv.historyError) || Boolean(conv.failedTurn.request.requestId && !conv.supportsRequestRecovery)}
                    onDismiss={conv.dismissFailedTurn}
                    onRetry={() => void conv.handleRetryFailedTurn()}
                  />
                </>
              ) : null}

              {!conv.isSending && conv.contextLimit && !conv.historyError ? (
                <ConversationContextLimit onStartNew={conv.isViewerConversationOwner && onStartNew ? () => onStartNew() : undefined} />
              ) : null}

              {!conv.historyError && !conv.messages.length && !conv.pendingUserMessage && !conv.failedTurn && !conv.contextLimit ? (
                <ConversationPlaceholder
                  fill
                  quote={emptyChatEntry?.text}
                  actionLabel={
                    conv.isViewerConversationOwner
                      ? conv.quotedTexts.length
                        ? "Add to conversation"
                        : canResume
                          ? "Resume conversation"
                          : "Start a conversation"
                      : undefined
                  }
                  onAction={() => {
                    if (!emptyChatEntry) return;
                    if (canResume) {
                      onOpenQuoteConversation?.(emptyChatEntry.id);
                      return;
                    }
                    if (conv.attachQuotedText({ quote: emptyChatEntry.text, pageNumber: emptyChatEntry.pageNumber,
                      sourcePdf: emptyChatEntry.sourcePdf, sourceAssociationId: emptyChatEntry.sourceAssociationId })) {
                      conv.refs.composerRef.current?.focus();
                    }
                  }}
                  fallback={bookTitle && <div className="conv-publication" dir="auto"><strong>{bookTitle}</strong>{bookSubtitle && <span>{bookSubtitle}</span>}</div>}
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
          areaRef={conv.refs.composerAreaRef}
          inputRef={conv.refs.composerRef}
          value={conv.composer}
          texts={conv.quotedTexts}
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
          placeholder={conv.savedPrompts.length ? "Type @ for tools, or ask anything…" : "Ask anything…"}
          sending={conv.isSending}
          saving={conv.isLoadingModels || conv.isLoadingHistory || Boolean(conv.historyError) || Boolean(conv.failedTurn?.request.requestId)}
          error={conv.error}
          thinkingExpanded={conv.thinkingExpanded}
          onThinkingExpandedChange={conv.setThinkingExpanded}
          tools={conv.savedPrompts}
          levels={conv.supportedThinking}
          thinking={conv.currentThinking}
          onThinkingChange={conv.setThinkingLevel}
          onSend={() => { setBrowsedQuotes(null); void conv.handleSend(); }}
        />
      ) : null}
      {shareQuote && <QuoteSharePreviewDialog quoteId={shareQuote.id} origin={shareQuote.origin} onShared={onShareDestination} onClose={() => setShareQuote(null)} />}
    </ConversationSurface>
  );
}
