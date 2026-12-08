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
  canSendConversationDraft,
  getMentionRange,
  getToolMention,
  readConversationDraft,
  type ConversationDraft,
} from "../../utils/conversationDraft";
import { markdownBackspace, markdownShortcut, restoreComposerDraft } from "../../utils/conversationComposerMarkdown";
import type { SavedPrompt } from "../../utils/conversationPrompts";
import { pageAttachmentKey, type PageAttachment } from "../../services/quotePageContext";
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
  attachments: ({ kind: "quote"; index: number } | { kind: "page"; ref: PageAttachment })[];
  renderPageAttachment: (ref: PageAttachment) => import("react").ReactNode;
  onCapturePages?: () => void;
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
  attachments,
  renderPageAttachment,
  onCapturePages,
}: ConversationComposerProps) {
  const disabled = sending || saving;
  const canSend = !disabled && canSendConversationDraft(value, tools);
  const listId = useId();
  const icon = useRef<SVGSVGElement>(null);
  const composing = useRef(false);
  const nativeEdit = useRef(false);
  const lastExternalValue = useRef<ConversationDraft | null>(null);
  const [mention, setMention] = useState<ReturnType<typeof getToolMention>>();
  const [dismissed, setDismissed] = useState<string>();
  const [optionIndex, setOptionIndex] = useState(0);
  const open = !disabled && mention !== undefined && dismissed !== mention.key;
  const captureTool: SavedPrompt = { id: -1, title: "Capture pages in view", prompt: "" };
  const matches = open
    ? [...(onCapturePages ? [captureTool] : []), ...tools].filter(
        ({ id, title }) =>
          title.toLocaleLowerCase().includes(mention.query.trim().toLocaleLowerCase()) &&
          !value.includes(id),
      )
    : [];
  const activeIndex = Math.min(optionIndex, matches.length - 1);

  useLayoutEffect(() => {
    const editor = inputRef.current;
    if (!editor || composing.current) return;
    // Keep the browser's selection and undo history on ordinary input.
    const current = readConversationDraft(editor);
    const previous = lastExternalValue.current;
    const changed = previous === null || previous.length !== value.length || previous.some((part, index) => part !== value[index]);
    lastExternalValue.current = value;
    if (changed && (current.length !== value.length || current.some((part, index) => part !== value[index]))) {
      restoreComposerDraft(editor, value, id => {
        const tool = tools.find(({ id: toolId }) => toolId === id);
        return createToolToken(tool ?? { id, title: "Unavailable tool" }, icon.current);
      });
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
    if (tool.id === -1) {
      range.deleteContents();
      range.collapse(true);
      selection.removeAllRanges(); selection.addRange(range);
      onCapturePages?.();
      readInput(editor);
      setMention(undefined);
      return;
    }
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

  function runNativeEdit(action: () => boolean) {
    nativeEdit.current = true;
    try { return action(); }
    finally { nativeEdit.current = false; }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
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
    if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key === " " && runNativeEdit(() => markdownShortcut(event.currentTarget, event.key))) {
      event.preventDefault();
      readInput(event.currentTarget);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !open && !event.ctrlKey && !event.metaKey) {
      const anchor = document.getSelection()?.anchorNode;
      const element = anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
      if (element?.closest("li")) {
        // Native Enter creates/removes list items and keeps list numbering live.
        return;
      }
      const quote = element?.closest("blockquote");
      if (quote) {
        // An empty quote exits the block; nonempty quotes continue natively.
        if (!quote.textContent?.trim() && !quote.querySelector("[data-tool-id]")) {
          if (runNativeEdit(() => document.execCommand("formatBlock", false, "div"))) {
            event.preventDefault();
            readInput(event.currentTarget);
          }
        }
        return;
      }
    }
    if (event.key === "Enter" && event.shiftKey && !open) {
      // Both newline shortcuts create real paragraphs/items. A soft break in
      // a list would indent the next line without giving it a marker, and a
      // soft break in a quote makes the blank-line exit engine-dependent.
      if (runNativeEdit(() => document.execCommand("insertParagraph"))) {
        event.preventDefault();
        readInput(event.currentTarget);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (open) {
        if (matches[activeIndex]) selectTool(matches[activeIndex]);
      } else if (canSend) {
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
      if (event.key === "Backspace" && !event.shiftKey && runNativeEdit(() => markdownBackspace(editor))) {
        event.preventDefault();
        readInput(editor);
        return;
      }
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
          onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain");
            event.preventDefault();
            if (!text) return;
            // Use the browser edit command so pasted text participates in Undo
            // and cannot import arbitrary HTML or become a quote attachment.
            const editor = event.currentTarget;
            if (!runNativeEdit(() => document.execCommand("insertText", false, text))) {
              // Some engines disable the native command. Preserve the paste as
              // plain text rather than silently discarding the clipboard.
              const selection = document.getSelection();
              if (!selection?.rangeCount) return;
              const range = selection.getRangeAt(0);
              if (!editor.contains(range.commonAncestorContainer)) return;
              range.deleteContents();
              const node = document.createTextNode(text);
              range.insertNode(node);
              range.setStartAfter(node);
              range.collapse(true);
              selection.removeAllRanges();
              selection.addRange(range);
            }
            readInput(editor);
          }}
          onDrop={(event) => event.preventDefault()}
          onInput={(event) => {
            const input = event.nativeEvent as InputEvent;
            if (input.isComposing || composing.current || nativeEdit.current) return;
            if (input.inputType === "insertText" && input.data === " ") {
              const typed = input.data;
              runNativeEdit(() => markdownShortcut(event.currentTarget, typed, true));
            }
            readInput(event.currentTarget);
          }}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(event) => { composing.current = false; readInput(event.currentTarget); }}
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
            disabled={!canSend}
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
