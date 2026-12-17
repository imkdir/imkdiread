import { ConfirmAction } from "../panel/PanelConfirmation";
import type { SelectedConversationTool, SavedPrompt } from "../../domain/knowledge";
import type { PageAttachment } from "../../domain/pageAttachments";
import { memo, useCallback, useMemo, useId, useLayoutEffect, useRef, type Ref, type ReactNode } from "react";
import { AppIcon } from "../icon";
import { CONTEXT_LIMIT_MESSAGE, type ConversationIssue, type ConversationProgress } from "../../domain/conversationPresentation";
import { splitPromptSuggestions, messageParts } from "../../utils/conversationPrompts";

export interface ConversationMessageItem {
  id: number;
  role: "user" | "assistant" | "meta";
  content: string;
  quoted_texts?: string[];
  page_attachments?: PageAttachment[];
  selected_tools?: SelectedConversationTool[];
}
import { ConversationMessageEditor } from "./ConversationMessageEditor";
import { ConversationCitationContext } from "./ConversationCitation";
import type { QuoteCitationGroup, QuoteCitationTarget } from "./quoteCitations";
import { ConversationMarkdownContent, ConversationUserMarkdownContent } from "./ConversationMarkdownContent";
import { ConversationToolCard, type ConversationToolActions } from "./ConversationTools";

export function ConversationQuotedCards({
  texts,
  expanded,
  onToggle,
  onSelect,
  activeIndex,
  onRemove,
  variant,
  onlyIndex,
}: {
  texts: string[];
  expanded: boolean;
  onToggle: () => void;
  onSelect?: (index: number) => void;
  activeIndex?: number | null;
  onRemove?: (index: number) => void;
  variant?: "composer" | "message";
  onlyIndex?: number;
}) {
  const groupId = useId();
  if (!texts.length) return null;
  const resolvedVariant = variant ?? (onRemove ? "composer" : "message");
  const inMessage = resolvedVariant === "message";
  const showBadge = texts.length > 1;

  return (
    <div
      className={inMessage ? "conv-quoted conv-quoted--message" : "conv-quoted"}
      role="group"
      aria-label="Quoted texts"
    >
      {texts.map((text, index) => {
        if (onlyIndex !== undefined && onlyIndex !== index) return null;
        const number = index + 1;
        const textId = `${groupId}-${number}`;
        const isActive = Boolean(onSelect && activeIndex === index);
        return (
          <div
            className={[
              "conv-quoted__card",
              isActive && "conv-quoted__card--active",
            ].filter(Boolean).join(" ")}
            key={index}
          >
            <button
              type="button"
              className="conv-quoted__toggle"
              aria-label={onSelect ? `Edit quoted text ${number}` : `Quoted text ${number}`}
              aria-pressed={onSelect ? isActive : undefined}
              aria-expanded={onSelect ? undefined : expanded}
              aria-controls={onSelect ? undefined : textId}
              aria-describedby={!onSelect && expanded ? textId : undefined}
              onClick={() => (onSelect ? onSelect(index) : onToggle())}
            >
              <span id={textId} className="conv-quoted__text">
                {text}
              </span>
              {showBadge && (
                <span className="conv-quoted__badge" aria-hidden="true">
                  {number}
                </span>
              )}
            </button>
            {onRemove ? (
              <button
                type="button"
                className="conv-quoted__remove"
                aria-label={`Remove quoted text ${number}`}
                onClick={() => onRemove(index)}
              >
                ×
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function ConversationUserMessage({
  content,
  quotedTexts = [],
  pageAttachments,
  selectedTools = [],
  onOpenQuotes,
  onCopy,
  onEdit,
  editing,
  busy = false,
  rowRef,
}: {
  content: string;
  quotedTexts?: string[];
  pageAttachments?: ReactNode;
  selectedTools?: SelectedConversationTool[];
  onOpenQuotes: (texts: string[]) => void;
  onCopy?: () => void;
  onEdit?: () => void;
  editing?: {
    value: string;
    onChange: (value: string) => void;
    onCancel: () => void;
    onSave: () => void;
    saveDisabled: boolean;
  };
  busy?: boolean;
  rowRef?: Ref<HTMLDivElement>;
}) {
  const isEditing = Boolean(editing);
  const parts = useMemo(() => messageParts(content, selectedTools), [content, selectedTools]);
  if (!isEditing && !parts.length && !quotedTexts.length && !pageAttachments) {
    return null;
  }
  const rowClasses = [
    "conv-msg",
    "conv-msg--user",
    isEditing && "conv-msg--editing",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div ref={rowRef} className={rowClasses}>
      <div className="conv-msg__user-stack">
        <div className="conv-attachment-row conv-attachment-row--message">
          {quotedTexts.length > 0 && <div className="conv-msg__quote-summary">
            <button type="button" className="conv-quoted__card conv-msg__quote-preview" onClick={() => onOpenQuotes(quotedTexts)} aria-label="View quoted passages">
              <span className="conv-quoted__text">{quotedTexts[0]}</span>
            </button>
            {quotedTexts.length > 1 && <button type="button" className="conv-msg__quote-count" onClick={() => onOpenQuotes(quotedTexts)} aria-label={`View all ${quotedTexts.length} quoted passages`}>+{quotedTexts.length - 1}</button>}
          </div>}
          {pageAttachments}
        </div>
        {(editing || parts.length > 0) && <div className="conv-msg__bubble">
        {editing ? (
          <>
          {selectedTools.length > 0 && <div className="conv-msg__text">{selectedTools.map((tool, i) => <span className="conv-tool-token" key={i}><AppIcon name="portion" size={16} /><span dir="auto">{tool.title}</span></span>)}</div>}
          <ConversationMessageEditor
            value={editing.value}
            onChange={editing.onChange}
            onCancel={editing.onCancel}
            onSave={editing.onSave}
            label="Edit message"
            saveLabel="Save"
            busy={busy}
            saveDisabled={editing.saveDisabled}
          />
          </>
        ) : (
          <ConversationUserMarkdownContent parts={parts} />
        )}
        </div>}
      </div>
      {!isEditing && (onCopy || onEdit) ? (
        <div className="conv-msg__hover-actions">
          {onCopy ? (
            <button
              type="button"
              className="conv-msg__hover-btn"
              onClick={onCopy}
              disabled={busy}
              aria-label="Copy message"
              title="Copy"
            >
              <AppIcon name="square-on-square" size="var(--conv-message-action-icon-size)" />
            </button>
          ) : null}
          {onEdit ? (
            <button
              type="button"
              className="conv-msg__hover-btn"
              onClick={onEdit}
              disabled={busy}
              aria-label="Edit message"
              title="Edit"
            >
              <AppIcon name="pencil-square" size="var(--conv-message-action-icon-size)" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export const ConversationAssistantMessage = memo(function ConversationAssistantMessage({
  message,
  savedPrompts,
  toolActions,
  onCopy,
  onReplyNode,
  citationGroups,
  onOpenCitation,
  resolvePageExcerpt,
  onOpenPageExcerpt,
  onSelectCitation,
}: {
  message: ConversationMessageItem;
  savedPrompts: SavedPrompt[];
  toolActions?: ConversationToolActions;
  onCopy: (text: string) => void;
  onReplyNode?: (id: number, node: HTMLDivElement | null) => void;
  citationGroups?: readonly QuoteCitationGroup[];
  onOpenCitation?: (target: QuoteCitationTarget, trigger: HTMLElement) => void;
  resolvePageExcerpt?: (replyId: number, excerpt: string) => Promise<PageAttachment | undefined>;
  onSelectCitation?: () => void;
  onOpenPageExcerpt?: (ref: PageAttachment, excerpt: string) => void;
}) {
  const sections = useMemo(() => splitPromptSuggestions(message.content), [message.content]);
  const replyRef = useCallback((node: HTMLDivElement | null) => {
    onReplyNode?.(message.id, node);
  }, [onReplyNode, message.id]);
  const citationContext = useMemo(() => onOpenCitation ? { groups: citationGroups ?? [], open: onOpenCitation,
    resolvePage: resolvePageExcerpt ? (excerpt: string) => resolvePageExcerpt(message.id, excerpt) : undefined,
    openPage: onOpenPageExcerpt, select: onSelectCitation } : null, [onOpenCitation, citationGroups, resolvePageExcerpt, message.id, onOpenPageExcerpt, onSelectCitation]);
  return (
    <ConversationCitationContext.Provider value={citationContext}>
    <div ref={replyRef}>
      {sections.map(({ text, tool }, index) => {
        const key = `${message.id}-${index}`;
        if (tool) {
          const saved =
            savedPrompts.find((item) => (item.source_prompt ?? item.prompt) === tool.prompt) ??
            savedPrompts.find((item) => item.prompt === tool.prompt);
          return (
            <ConversationToolCard
              key={key}
              text={text}
              suggestion={tool}
              saved={saved}
              actions={toolActions}
            />
          );
        }
        return (
          <div key={key} className="conv-msg conv-msg--assistant conv-msg--copyable">
            <div className="conv-msg__bubble">
              <ConversationMarkdownContent content={text} />
            </div>
            <button
              type="button"
              className="conv-msg__copy-btn"
              onClick={() => onCopy(text)}
              aria-label="Copy reply"
              title="Copy"
            >
              <AppIcon name="square-on-square" size="var(--conv-message-action-icon-size)" />
            </button>
          </div>
        );
      })}
    </div>
    </ConversationCitationContext.Provider>
  );
});

export function ConversationDivider({ title, message }: { title: string; message?: string }) {
  return (
    <div className="conv-msg conv-msg--meta">
      <div className="conv-divider">
        <span>{title}</span>
      </div>
      {message && <p className="conv-divider__detail">{message}</p>}
    </div>
  );
}

export function ConversationFailure({
  issue,
  disabled,
  onRetry,
  onDismiss,
  receiptId,
}: {
  issue: ConversationIssue;
  disabled: boolean;
  onRetry: () => void;
  onDismiss?: (confirmedRequestId?: string) => void;
  receiptId?: string;
}) {
  return (
    <div className="conv-msg conv-msg--meta">
      <div role="alert" className="conv-msg__notice">
        <ConversationDivider title="Reply interrupted" message={issue.message} />
      </div>
      {onDismiss && (receiptId
        ? <ConfirmAction key={receiptId} title="Abandon conversation recovery?"
            message="The earlier request may already have been saved. Review the conversation history before sending it again."
            acceptLabel="Abandon recovery" onAccept={() => onDismiss(receiptId)}
            trigger={props => <button {...props} type="button" className="conv-msg__retry-btn" aria-label="Abandon recovery" title="Abandon recovery">×</button>} />
        : <button type="button" className="conv-msg__retry-btn" onClick={() => onDismiss()} aria-label="Dismiss" title="Dismiss">×</button>)}
      {issue.retryable && (
        <button
          type="button"
          className="conv-msg__retry-btn"
          onClick={onRetry}
          disabled={disabled}
          aria-label="Try again"
          title="Retry"
        >
          <AppIcon name="retry" size={20} />
        </button>
      )}
    </div>
  );
}

export function ConversationContextLimit({ onStartNew }: { onStartNew?: () => void }) {
  return (
    <div className="conv-msg conv-msg--meta conv-context-limit">
      <div role="alert" className="conv-msg__notice">
        <ConversationDivider title="Context limit reached" message={CONTEXT_LIMIT_MESSAGE} />
      </div>
      {onStartNew && <button type="button" className="conv-msg__retry-btn conv-context-limit__action" onClick={onStartNew}>
        <AppIcon name="message-shine" size={18} />
        <span>Start new chat</span>
      </button>}
    </div>
  );
}

function ConversationCompactionProgress() {
  return (
    <div className="conv-compaction-progress">
      <span className="plato-btn__activity" aria-hidden="true" />
      <span className="conv-compaction-progress__label">Compacting context</span>
    </div>
  );
}

export function ConversationTypingIndicator({ stage = "responding" }: { stage?: ConversationProgress }) {
  return (
    <div className="conv-msg conv-msg--assistant">
      <div className="conv-pending-response" role="status" aria-label={stage === "compacting" ? "Compacting context" : "Generating reply"}>
        {stage === "compacting" ? <ConversationCompactionProgress /> : (
          <div className="conv-typing" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        )}
      </div>
    </div>
  );
}

export function ConversationQuoteBrowser({ texts, citation, onClose, top, bottom }: { texts: string[]; citation?: QuoteCitationTarget | null; onClose: () => void; top: number; bottom: number }) {
  const listRef = useRef<HTMLDivElement>(null);
  const citedCard = useRef<HTMLElement>(null);
  const highlight = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    const card = citedCard.current;
    const mark = highlight.current;
    if (!list || !card || !mark) return;
    // Move only the existing quote browser's scrollers, never the workspace.
    const viewport = list.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    if (bounds.left < viewport.left || bounds.right > viewport.left + list.clientWidth) {
      list.scrollLeft += bounds.left - viewport.left;
    }
    const citedBounds = mark.getBoundingClientRect();
    if (citedBounds.top < bounds.top || citedBounds.bottom > bounds.top + card.clientHeight) {
      card.scrollTop += citedBounds.top - bounds.top - card.clientHeight / 3;
    }
  }, [citation, top, bottom]);
  return <section className="conv-quote-browser" aria-label="Quoted passages" style={{ top, bottom }} onKeyDown={event => {
    if (event.key === "Escape") { event.stopPropagation(); event.preventDefault(); onClose(); }
  }}>
    <div className="conv-quote-browser__header">
      <button type="button" autoFocus onClick={onClose} aria-label="Back to conversation"><AppIcon name="arrow-left" size={18} /></button>
      <span>{texts.length === 1 ? "Quote" : `${texts.length} quotes`}</span>
    </div>
    <div ref={listRef} className="conv-quote-browser__list" tabIndex={0} aria-label="Horizontal list of quoted passages">
      {texts.map((text, index) => <article ref={citation?.index === index ? citedCard : undefined} className="conv-quoted__card conv-quote-browser__card" key={index}>
        <span className="conv-quote-browser__number">{index + 1} / {texts.length}</span>
        <blockquote dir="auto">{citation?.index === index ? <>{text.slice(0, citation.start)}<mark ref={highlight} className="conv-quote-browser__citation">{text.slice(citation.start, citation.end)}</mark>{text.slice(citation.end)}</> : text}</blockquote>
      </article>)}
    </div>
  </section>;
}
