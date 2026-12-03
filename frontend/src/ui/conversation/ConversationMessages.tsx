import { useId, useLayoutEffect, useRef, type Ref } from "react";
import { AppIcon } from "../../components/AppIcon";
import type { ConversationIssue } from "../../services/quoteConversationService";
import type { ConversationMessage } from "../../types";
import { splitPromptSuggestions, type SavedPrompt } from "../../utils/conversationPrompts";
import { resizeTextarea } from "../../utils/resizeConversationTextarea";
import { parseAssistantMessageSections, renderAssistantBlocks } from "./ConversationMarkdown";
import { ConversationToolCard, type ConversationToolActions } from "./ConversationTools";

export function ConversationQuotedCards({
  texts,
  expanded,
  onToggle,
  onRemove,
  variant,
}: {
  texts: string[];
  expanded: boolean;
  onToggle: () => void;
  onRemove?: (index: number) => void;
  variant?: "composer" | "message";
}) {
  const groupId = useId();
  if (!texts.length) return null;
  const resolvedVariant = variant ?? (onRemove ? "composer" : "message");
  const inMessage = resolvedVariant === "message";
  const showBadge = !inMessage || texts.length > 1;

  return (
    <div
      className={inMessage ? "conv-quoted conv-quoted--message" : "conv-quoted"}
      role="group"
      aria-label="Quoted texts"
    >
      {texts.map((text, index) => {
        const number = index + 1;
        const textId = `${groupId}-${number}`;
        return (
          <div className="conv-quoted__card" key={index}>
            <button
              type="button"
              className="conv-quoted__toggle"
              aria-label={`Quoted text ${number}`}
              aria-expanded={expanded}
              aria-controls={textId}
              aria-describedby={expanded ? textId : undefined}
              onClick={onToggle}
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

export function ConversationMessageEditor({
  value,
  onChange,
  onCancel,
  onSave,
  saveLabel,
  label,
  busy,
  saveDisabled,
}: {
  value: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onSave: () => void;
  saveLabel: string;
  label: string;
  busy: boolean;
  saveDisabled: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => resizeTextarea(input.current), [value]);

  return (
    <>
      <div className="conv-editor__shell">
        <textarea
          ref={input}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (!busy) onCancel();
            } else if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (!busy && !saveDisabled) onSave();
            }
          }}
          aria-label={label}
          className="conv-editor__input"
          dir="auto"
          readOnly={busy}
          autoFocus
        />
      </div>
      <div className="conv-editor__actions">
        <button
          type="button"
          className="conv-editor__btn conv-editor__btn--ghost"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
        <button
          type="button"
          className="conv-editor__btn conv-editor__btn--primary"
          onClick={onSave}
          disabled={busy || saveDisabled}
        >
          {saveLabel}
        </button>
      </div>
    </>
  );
}

function splitParagraphs(content: string) {
  return String(content || "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

export function ConversationUserMessage({
  content,
  quotedTexts = [],
  quotedExpanded,
  onToggleQuoted,
  onCopy,
  onEdit,
  editing,
  busy = false,
  rowRef,
}: {
  content: string;
  quotedTexts?: string[];
  quotedExpanded: boolean;
  onToggleQuoted: () => void;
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
  const rowClasses = [
    "conv-msg",
    "conv-msg--user",
    isEditing && "conv-msg--editing",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div ref={rowRef} className={rowClasses}>
      {!isEditing && (onCopy || onEdit) ? (
        <div className="conv-msg__hover-actions">
          {onCopy ? (
            <button
              type="button"
              className="conv-msg__hover-btn"
              onClick={onCopy}
              disabled={busy}
              aria-label="Copy message"
              title="Copy message"
            >
              <AppIcon name="copy" size={22} />
            </button>
          ) : null}
          {onEdit ? (
            <button
              type="button"
              className="conv-msg__hover-btn"
              onClick={onEdit}
              disabled={busy}
              aria-label="Edit latest message"
              title="Edit latest message"
            >
              <AppIcon name="edit" size={18} />
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="conv-msg__bubble">
        <ConversationQuotedCards
          texts={quotedTexts}
          expanded={quotedExpanded}
          onToggle={onToggleQuoted}
          variant="message"
        />
        {editing ? (
          <ConversationMessageEditor
            value={editing.value}
            onChange={editing.onChange}
            onCancel={editing.onCancel}
            onSave={editing.onSave}
            label="Edit latest message"
            saveLabel="Update"
            busy={busy}
            saveDisabled={editing.saveDisabled}
          />
        ) : (
          splitParagraphs(content).map((paragraph, index) => (
            <p key={index} className="conv-msg__text">
              {paragraph}
            </p>
          ))
        )}
      </div>
    </div>
  );
}

export function ConversationAssistantMessage({
  message,
  savedPrompts,
  toolActions,
  onCopy,
  replyRef,
}: {
  message: ConversationMessage;
  savedPrompts: SavedPrompt[];
  toolActions?: ConversationToolActions;
  onCopy: (text: string) => void;
  replyRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={replyRef}>
      {splitPromptSuggestions(message.content).map(({ text, tool }, index) => {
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
              messageKey={key}
              saved={saved}
              actions={toolActions}
            />
          );
        }
        const { contentBlocks, translatorNoteBlocks } = parseAssistantMessageSections(text);
        return (
          <div key={key} className="conv-msg conv-msg--assistant conv-msg--copyable">
            <div className="conv-msg__bubble">
              <div className="conv-md">
                {renderAssistantBlocks(contentBlocks, key)}
                {translatorNoteBlocks?.length ? (
                  <div className="conv-note-card">
                    <p className="conv-note-card__label">Translator note</p>
                    <div className="conv-note-card__content">
                      {renderAssistantBlocks(translatorNoteBlocks, `${key}-note`)}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              className="conv-msg__copy-btn"
              onClick={() => onCopy(text)}
              aria-label="Copy response"
              title="Copy response"
            >
              <AppIcon name="copy" size={22} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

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
}: {
  issue: ConversationIssue;
  disabled: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="conv-msg conv-msg--meta">
      <div role="alert" className="conv-msg__notice">
        <ConversationDivider title="Reply interrupted" message={issue.message} />
      </div>
      {issue.retryable && (
        <button
          type="button"
          className="conv-msg__retry-btn"
          onClick={onRetry}
          disabled={disabled}
          aria-label="Try again"
          title="Try again"
        >
          <AppIcon name="retry" size={20} />
        </button>
      )}
    </div>
  );
}

export function ConversationTypingIndicator() {
  return (
    <div className="conv-msg conv-msg--assistant">
      <div className="conv-typing" aria-label="Generating response">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
