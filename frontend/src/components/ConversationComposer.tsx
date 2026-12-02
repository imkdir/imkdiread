import type { KeyboardEvent, RefObject } from "react";
import type { ThinkingLevel } from "../services/quoteConversationService";
import type { ReusablePrompt } from "../utils/conversationPrompts";
import { resizeTextarea } from "../utils/resizeConversationTextarea";
import { AppIcon } from "./AppIcon";
import { ConversationTools, type ComposerMenu } from "./ConversationTools";
import { QuotedTextCards } from "./QuotedTextCards";

interface ConversationComposerProps {
  areaRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  texts: string[];
  expanded: boolean;
  onToggle: () => void;
  onRemove: (index: number) => void;
  onPaste: (text: string) => void;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  placeholder: string;
  sending: boolean;
  saving: boolean;
  error: string | null;
  menu: ComposerMenu;
  setMenu: (menu: ComposerMenu) => void;
  tools: ReusablePrompt[];
  onInsert: (prompt: string) => void;
  levels: ThinkingLevel[];
  thinking: ThinkingLevel;
  onThinkingChange: (level: ThinkingLevel) => void;
  onSend: () => void;
}

export function ConversationComposer({
  areaRef, inputRef, value, texts, expanded, onToggle, onRemove, onPaste,
  onChange, onKeyDown, placeholder, sending, saving, error, menu, setMenu,
  tools, onInsert, levels, thinking, onThinkingChange, onSend,
}: ConversationComposerProps) {
  const disabled = sending || saving;
  return (
    <div ref={areaRef} className="quote-chat__composer">
      <div className="quote-chat__composer-frame">
        <QuotedTextCards texts={texts} expanded={expanded} onToggle={onToggle} onRemove={onRemove} />
        <textarea
          ref={(node) => {
            inputRef.current = node;
            resizeTextarea(node, { maxLines: 5 });
          }}
          value={value}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain");
            if (!text.trim()) return;
            event.preventDefault();
            onPaste(text);
          }}
          onChange={(event) => {
            onChange(event.currentTarget.value);
            resizeTextarea(event.currentTarget, { maxLines: 5 });
          }}
          onKeyDown={onKeyDown}
          className="quote-chat__textarea"
          placeholder={placeholder}
          disabled={disabled}
          autoFocus
        />
        <div className="quote-chat__controls">
          <ConversationTools disabled={disabled} menu={menu} setMenu={setMenu} tools={tools}
            onInsert={onInsert} levels={levels} thinking={thinking} onThinkingChange={onThinkingChange} />
          <button type="button" className="quote-chat__send quote-chat__send--icon"
            onClick={onSend} disabled={disabled || (!value.trim() && !texts.length)}
            aria-label={sending ? "Sending message" : "Send message"} title={sending ? "Sending..." : "Send"}>
            <AppIcon name="send" size={22} />
          </button>
        </div>
      </div>
      {error && <p className="quote-chat__error" role="alert">{error}</p>}
    </div>
  );
}
