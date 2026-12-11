import type { SavedPrompt } from "../../domain/knowledge";
import type { RefObject } from "react";
import { AppIcon } from "../icon";
import type { ThinkingLevel } from "../../domain/conversationPresentation";
import type { ConversationDraft } from "../../utils/conversationDraft";
import { useConversationComposerInteraction } from "./useConversationComposerInteraction";
import { pageAttachmentKey, type PageAttachment } from "../../domain/pageAttachments";
import { ConversationQuotedCards } from "./ConversationMessages";
import { ConversationThinkingControl, ConversationToolPicker } from "./ConversationTools";

export interface ConversationComposerProps {
  modelControl?: import("react").ReactNode;
  areaRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLDivElement | null>;
  value: ConversationDraft;
  texts: string[];
  expanded: boolean;
  onToggle: () => void;
  editingQuoteIndex?: number | null;
  onEditQuote?: (index: number) => void;
  onRemove: (index: number) => void;
  onChange: (value: ConversationDraft) => void;
  placeholder: string;
  active: boolean;
  sending: boolean;
  saving: boolean;
  thinkingExpanded: boolean;
  onThinkingExpandedChange: (expanded: boolean) => void;
  tools: SavedPrompt[];
  levels: ThinkingLevel[];
  thinking: ThinkingLevel;
  onThinkingChange: (level: ThinkingLevel) => void;
  onSend: () => void;
  attachments: ({ kind: "quote"; index: number } | { kind: "page"; ref: PageAttachment })[];
  renderPageAttachment: (ref: PageAttachment) => import("react").ReactNode;
  onCapturePages?: (id: string) => void;
  onPageCaptureHistory: (id: string, undone: boolean) => void;
}

export function ConversationComposer({
  modelControl,
  areaRef,
  inputRef,
  value,
  texts,
  expanded,
  onToggle,
  editingQuoteIndex,
  onEditQuote,
  onRemove,
  onChange,
  placeholder,
  active,
  sending,
  saving,
  thinkingExpanded,
  onThinkingExpandedChange,
  tools,
  levels,
  thinking,
  onThinkingChange,
  onSend,
  attachments,
  renderPageAttachment,
  onCapturePages,
  onPageCaptureHistory,
}: ConversationComposerProps) {
  const disabled = sending || saving;
  const { canSend, listId, icon, open, matches, activeIndex, selectTool, inputHandlers } = useConversationComposerInteraction({
    inputRef, value, tools, active, disabled, onChange, onSend, onCapturePages, onPageCaptureHistory,
  });

  return (
    <div ref={areaRef} className="conv-composer">
      <span hidden>
        <AppIcon ref={icon} name="toolbox" size={16} />
      </span>
      {open && (
        <ConversationToolPicker
          listId={listId}
          matches={matches}
          activeIndex={activeIndex}
          hasTools={tools.length > 0 || Boolean(onCapturePages)}
          onSelect={selectTool}
        />
      )}
      <div className="conv-composer__frame">
        <div className="conv-attachment-row conv-attachment-row--composer">
          {attachments.map(item => item.kind === "page" ? (
            <div className="conv-page-attachments" key={pageAttachmentKey(item.ref)}>{renderPageAttachment(item.ref)}</div>
          ) : (
            <ConversationQuotedCards
              key={`quote:${item.index}`}
              texts={texts}
              onlyIndex={item.index}
              expanded={expanded}
              onToggle={onToggle}
              activeIndex={editingQuoteIndex}
              onSelect={disabled ? undefined : onEditQuote}
              onRemove={disabled ? undefined : onRemove}
              variant="composer"
            />
          ))}
        </div>
        <div
          ref={inputRef}
          role="textbox"
          contentEditable={!disabled}
          suppressContentEditableWarning
          aria-label="Conversation message"
          aria-multiline="true"
          aria-placeholder={placeholder}
          aria-disabled={disabled}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          data-placeholder={value.length ? undefined : placeholder}
          className="conv-composer__input"
          {...inputHandlers}
        />
        <div className="conv-composer__controls">
          {modelControl}
          <ConversationThinkingControl
            disabled={disabled}
            expanded={thinkingExpanded}
            onExpandedChange={onThinkingExpandedChange}
            levels={levels}
            thinking={thinking}
            onThinkingChange={onThinkingChange}
          />
          <button
            type="button"
            className="conv-composer__send"
            onClick={onSend}
            disabled={!canSend}
            aria-label={sending ? "Sending message" : "Send message"}
            title={sending ? "Sending…" : "Send"}
          >
            <AppIcon name="send" size={22} />
          </button>
        </div>
      </div>
    </div>
  );
}
