import { useId, useState, type KeyboardEvent, type RefObject } from "react";
import type { ThinkingLevel } from "../services/quoteConversationService";
import type { ReusablePrompt } from "../utils/conversationPrompts";
import { resizeTextarea } from "../utils/resizeConversationTextarea";
import { AppIcon } from "./AppIcon";
import { ConversationTools } from "./ConversationTools";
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
  thinkingExpanded: boolean;
  onThinkingExpandedChange: (expanded: boolean) => void;
  tools: ReusablePrompt[];
  selectedTools: ReusablePrompt[];
  onSelectTool: (tool: ReusablePrompt, nextValue: string) => void;
  onRemoveTool: (tool: ReusablePrompt) => void;
  levels: ThinkingLevel[];
  thinking: ThinkingLevel;
  onThinkingChange: (level: ThinkingLevel) => void;
  onSend: () => void;
}

export function ConversationComposer({
  areaRef, inputRef, value, texts, expanded, onToggle, onRemove, onPaste,
  onChange, onKeyDown, placeholder, sending, saving, error, thinkingExpanded, onThinkingExpandedChange,
  tools, selectedTools, onSelectTool, onRemoveTool, levels, thinking, onThinkingChange, onSend,
}: ConversationComposerProps) {
  const disabled = sending || saving;
  const listId = useId();
  const [caret, setCaret] = useState<number>();
  const [dismissedAt, setDismissedAt] = useState<number>();
  const [optionIndex, setOptionIndex] = useState(0);
  const prefix = caret == null ? "" : value.slice(0, caret);
  const mention = /(?:^|\s)@([^@\r\n]*)$/.exec(prefix);
  const term = mention?.[1];
  const mentionStart = term == null ? undefined : prefix.length - term.length - 1;
  const open = !disabled && term != null && !/^\s/.test(term) && dismissedAt !== mentionStart;
  const matches = open ? tools.filter(({ title, prompt }) =>
    title.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()) &&
    !selectedTools.some((tool) => tool.prompt === prompt)) : [];
  const activeIndex = Math.min(optionIndex, matches.length - 1);

  function updateCaret(input: HTMLTextAreaElement) {
    const next = input.selectionStart === input.selectionEnd ? input.selectionStart : undefined;
    if (next === undefined || dismissedAt !== undefined && !input.value.slice(dismissedAt, next).startsWith("@")) {
      setDismissedAt(undefined);
    }
    setCaret(next);
  }

  function selectTool(tool: ReusablePrompt) {
    if (mentionStart == null || caret == null) return;
    const remaining = value.slice(caret);
    const before = value.slice(0, mentionStart);
    const trimGap = before.endsWith(" ") && remaining.startsWith(" ") ? 1 : 0;
    onSelectTool(tool, before + remaining.slice(trimGap));
    setDismissedAt(undefined);
    setCaret(undefined);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(before.length, before.length);
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissedAt(mentionStart);
      return;
    }
    if (open && matches.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const next = (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
      setOptionIndex(next);
      document.getElementById(listId + "-" + next)?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (open && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (matches[activeIndex]) selectTool(matches[activeIndex]);
      return;
    }
    onKeyDown(event);
  }
  return (
    <div ref={areaRef} className="quote-chat__composer">
      {open && (
        <div className="quote-chat__inline-dropdown conversation-tool-picker">
          {matches.length ? (
            <div id={listId} role="listbox" aria-label="Saved tools">
              {matches.map((tool, index) => (
                <button type="button" key={tool.prompt} id={listId + "-" + index}
                  className="quote-chat__inline-item conversation-tool-picker__option" role="option"
                  aria-selected={index === activeIndex} tabIndex={-1}
                  onMouseDown={(event) => event.preventDefault()} onClick={() => selectTool(tool)}>
                  <AppIcon name="toolbox" size={18} />
                  <span dir="auto">{tool.title}</span>
                </button>
              ))}
            </div>
          ) : <p id={listId} role="status">{tools.length ? "No matching tools." : "No saved tools yet."}</p>}
        </div>
      )}
      <div className="quote-chat__composer-frame">
        <QuotedTextCards texts={texts} expanded={expanded} onToggle={onToggle} onRemove={onRemove} />
        {selectedTools.length > 0 && (
          <div className="conversation-tool-chips" aria-label="Selected tools">
            {selectedTools.map((tool) => (
              <button type="button" key={tool.prompt} className="conversation-tool-chip"
                aria-label={"Remove tool " + tool.title} onClick={() => onRemoveTool(tool)} disabled={disabled}>
                <AppIcon name="toolbox" size={16} />
                <span dir="auto">{tool.title}</span>
                <AppIcon name="close" size={12} />
              </button>
            ))}
          </div>
        )}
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
            setOptionIndex(0);
            updateCaret(event.currentTarget);
            resizeTextarea(event.currentTarget, { maxLines: 5 });
          }}
          onSelect={(event) => updateCaret(event.currentTarget)}
          onFocus={(event) => updateCaret(event.currentTarget)}
          onBlur={() => setCaret(undefined)}
          onKeyDown={handleKeyDown}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && activeIndex >= 0 ? listId + "-" + activeIndex : undefined}
          className="quote-chat__textarea"
          placeholder={placeholder}
          disabled={disabled}
          autoFocus
        />
        <div className="quote-chat__controls">
          <ConversationTools disabled={disabled} expanded={thinkingExpanded} onExpandedChange={onThinkingExpandedChange}
            levels={levels} thinking={thinking} onThinkingChange={onThinkingChange} />
          <button type="button" className="quote-chat__send quote-chat__send--icon"
            onClick={onSend} disabled={disabled || (!value.trim() && !texts.length && !selectedTools.length)}
            aria-label={sending ? "Sending message" : "Send message"} title={sending ? "Sending..." : "Send"}>
            <AppIcon name="send" size={22} />
          </button>
        </div>
      </div>
      {error && <p className="quote-chat__error" role="alert">{error}</p>}
    </div>
  );
}
