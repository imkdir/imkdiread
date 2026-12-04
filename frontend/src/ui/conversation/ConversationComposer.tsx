import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { AppIcon } from "../../components/AppIcon";
import type { ThinkingLevel } from "../../services/quoteConversationService";
import {
  getAdjacentTool,
  getDraftText,
  getMentionRange,
  getToolMention,
  readConversationDraft,
  type ConversationDraft,
} from "../../utils/conversationDraft";
import type { SavedPrompt } from "../../utils/conversationPrompts";
import { ConversationQuotedCards } from "./ConversationMessages";
import { ConversationThinkingControl, ConversationToolPicker } from "./ConversationTools";

export interface ConversationComposerProps {
  areaRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLDivElement | null>;
  value: ConversationDraft;
  texts: string[];
  expanded: boolean;
  onToggle: () => void;
  editingQuoteIndex?: number | null;
  onEditQuote?: (index: number) => void;
  onRemove: (index: number) => void;
  onPaste: (text: string) => void;
  onChange: (value: ConversationDraft) => void;
  placeholder: string;
  sending: boolean;
  saving: boolean;
  error: string | null;
  thinkingExpanded: boolean;
  onThinkingExpandedChange: (expanded: boolean) => void;
  tools: SavedPrompt[];
  levels: ThinkingLevel[];
  thinking: ThinkingLevel;
  onThinkingChange: (level: ThinkingLevel) => void;
  onSend: () => void;
}

function createToolToken(tool: Pick<SavedPrompt, "id" | "title">, icon: SVGSVGElement | null) {
  const token = document.createElement("span");
  token.className = "conv-tool-token";
  token.contentEditable = "false";
  token.dataset.toolId = String(tool.id);
  const label = document.createElement("span");
  label.dir = "auto";
  label.textContent = tool.title;
  if (icon) token.append(icon.cloneNode(true));
  token.append(label);
  return token;
}

export function ConversationComposer({
  areaRef,
  inputRef,
  value,
  texts,
  expanded,
  onToggle,
  editingQuoteIndex,
  onEditQuote,
  onRemove,
  onPaste,
  onChange,
  placeholder,
  sending,
  saving,
  error,
  thinkingExpanded,
  onThinkingExpandedChange,
  tools,
  levels,
  thinking,
  onThinkingChange,
  onSend,
}: ConversationComposerProps) {
  const disabled = sending || saving;
  const listId = useId();
  const icon = useRef<SVGSVGElement>(null);
  const [mention, setMention] = useState<ReturnType<typeof getToolMention>>();
  const [dismissed, setDismissed] = useState<string>();
  const [optionIndex, setOptionIndex] = useState(0);
  const open = !disabled && mention !== undefined && dismissed !== mention.key;
  const matches = open
    ? tools.filter(
        ({ id, title }) =>
          title.toLocaleLowerCase().includes(mention.query.trim().toLocaleLowerCase()) &&
          !value.includes(id),
      )
    : [];
  const activeIndex = Math.min(optionIndex, matches.length - 1);

  useLayoutEffect(() => {
    const editor = inputRef.current;
    if (!editor) return;
    // Keep the browser's selection and undo history on ordinary input.
    const current = readConversationDraft(editor);
    if (current.length !== value.length || current.some((part, index) => part !== value[index])) {
      editor.replaceChildren(
        ...value.flatMap((part): (string | HTMLElement)[] => {
          if (typeof part === "string") return [part];
          const tool = tools.find(({ id }) => id === part);
          return [createToolToken(tool ?? { id: part, title: "Unavailable tool" }, icon.current)];
        }),
      );
      if (typeof value.at(-1) === "string" && String(value.at(-1)).endsWith("\n")) {
        editor.append(document.createElement("br"));
      }
    } else {
      for (const token of editor.querySelectorAll<HTMLElement>("[data-tool-id]")) {
        const label = token.lastElementChild;
        const tool = tools.find(({ id }) => id === Number(token.dataset.toolId));
        const title = tool?.title ?? "Unavailable tool";
        if (label && label.textContent !== title) label.textContent = title;
      }
    }
  }, [inputRef, tools, value]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [inputRef]);

  useEffect(() => {
    function updateSelection() {
      const editor = inputRef.current;
      const next =
        editor && document.activeElement === editor ? getToolMention(editor) : undefined;
      setMention((previous) =>
        previous?.query === next?.query && previous?.key === next?.key ? previous : next,
      );
      setDismissed((previous) => (previous === next?.key ? previous : undefined));
    }
    document.addEventListener("selectionchange", updateSelection);
    return () => document.removeEventListener("selectionchange", updateSelection);
  }, [inputRef]);

  function readInput(editor: HTMLElement) {
    onChange(readConversationDraft(editor));
    setOptionIndex(0);
    setMention(getToolMention(editor));
  }

  function selectTool(tool: SavedPrompt) {
    const editor = inputRef.current;
    if (!editor || !mention) return;
    const range = getMentionRange(editor, mention.query);
    const selection = document.getSelection();
    if (!range || !selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
    const token = createToolToken(tool, icon.current);
    let inserted = token;
    if (document.execCommand("insertHTML", false, token.outerHTML)) {
      inserted = editor.querySelector(`[data-tool-id="${tool.id}"]`) ?? token;
    } else {
      range.deleteContents();
      range.insertNode(token);
    }
    if (editor.contains(inserted)) {
      range.setStartAfter(inserted);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    readInput(editor);
    setDismissed(undefined);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(mention.key);
      return;
    }
    if (open && matches.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const next =
        (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
      setOptionIndex(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (open) {
        if (matches[activeIndex]) selectTool(matches[activeIndex]);
      } else if (!disabled) {
        onSend();
      }
      return;
    }
    if (
      (event.key === "Backspace" || event.key === "Delete") &&
      !event.altKey &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      const editor = event.currentTarget;
      const selection = document.getSelection();
      const token = selection && getAdjacentTool(editor, event.key === "Backspace");
      if (token) {
        event.preventDefault();
        const range = document.createRange();
        range.selectNode(token);
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand("delete");
        if (editor.contains(token)) {
          range.selectNode(token);
          range.deleteContents();
          selection.removeAllRanges();
          selection.addRange(range);
        }
        readInput(editor);
      }
    }
  }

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
          hasTools={tools.length > 0}
          onSelect={selectTool}
        />
      )}
      <div className="conv-composer__frame">
        <ConversationQuotedCards
          texts={texts}
          expanded={expanded}
          onToggle={onToggle}
          activeIndex={editingQuoteIndex}
          onSelect={disabled ? undefined : onEditQuote}
          onRemove={disabled ? undefined : onRemove}
          variant="composer"
        />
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
          onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain");
            event.preventDefault();
            if (text.trim()) onPaste(text);
          }}
          onDrop={(event) => event.preventDefault()}
          onInput={(event) => readInput(event.currentTarget)}
          onBlur={() => setMention(undefined)}
          onKeyDown={handleKeyDown}
        />
        <div className="conv-composer__controls">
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
            disabled={
              disabled ||
              (!getDraftText(value).trim() &&
                !texts.length &&
                !value.some((part) => typeof part === "number"))
            }
            aria-label={sending ? "Sending message" : "Send message"}
            title={sending ? "Sending…" : "Send"}
          >
            <AppIcon name="send" size={22} />
          </button>
        </div>
      </div>
      {error && (
        <p className="conv-composer__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
