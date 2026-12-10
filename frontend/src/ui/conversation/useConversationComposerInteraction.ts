import type { SavedPrompt } from "../../domain/knowledge";
import { useEffect, useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type RefObject } from "react";
import { getAdjacentTool, canSendConversationDraft, getComposerSelection, getMentionRange, getToolMention, readConversationDraft, type ConversationDraft } from "../../utils/conversationDraft";
import { markdownBackspace, markdownShortcut, restoreComposerDraft } from "./conversationComposerMarkdown";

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

function placeCaretAfter(node: Node) {
  const document = node.ownerDocument;
  const selection = document?.getSelection();
  if (!document || !selection) return;
  const range = document.createRange();
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function revealComposerCaret(editor: HTMLElement) {
  if (editor.ownerDocument.activeElement !== editor || editor.scrollHeight <= editor.clientHeight) return;
  const caret = getComposerSelection(editor);
  if (!caret?.collapsed) return;
  let rect = caret.getBoundingClientRect();
  if (!rect.height && caret.startContainer instanceof HTMLElement) {
    const next = caret.startContainer.childNodes[caret.startOffset];
    if (next instanceof HTMLBRElement) rect = next.getBoundingClientRect();
  }
  if (!rect.height) {
    // Some engines give an empty trailing paragraph no range rectangle.
    const tail = caret.cloneRange();
    tail.setEnd(editor, editor.childNodes.length);
    if (!tail.toString()) editor.scrollTop = editor.scrollHeight - editor.clientHeight;
    return;
  }
  const top = editor.getBoundingClientRect().top + editor.clientTop;
  const bottom = top + editor.clientHeight;
  if (rect.bottom > bottom) editor.scrollTop += Math.ceil(rect.bottom - bottom);
  else if (rect.top < top) editor.scrollTop -= Math.ceil(top - rect.top);
}

type ComposerInteractionOptions = {
  inputRef: RefObject<HTMLDivElement | null>;
  value: ConversationDraft;
  tools: SavedPrompt[];
  active: boolean;
  disabled: boolean;
  onChange: (value: ConversationDraft) => void;
  onSend: () => void;
  onCapturePages?: (id: string) => void;
  onPageCaptureHistory: (id: string, undone: boolean) => void;
};

// The mounted composer owns its native selection, IME and undo lifecycle.
export function useConversationComposerInteraction({ inputRef, value, tools, active, disabled, onChange, onSend, onCapturePages, onPageCaptureHistory }: ComposerInteractionOptions) {
  const canSend = !disabled && canSendConversationDraft(value, tools);
  const listId = useId();
  const icon = useRef<SVGSVGElement>(null);
  const composing = useRef(false);
  const caretScrollFrame = useRef<number | undefined>(undefined);
  const nativeEdit = useRef(false);
  const nextCapture = useRef(0);
  const pageCaptures = useRef(new Set<string>());
  const lastExternalValue = useRef<ConversationDraft | null>(null);
  const [mention, setMention] = useState<ReturnType<typeof getToolMention>>();
  const [dismissed, setDismissed] = useState<string>();
  const [optionIndex, setOptionIndex] = useState(0);
  const open = active && !disabled && mention !== undefined && dismissed !== mention.key;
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
      pageCaptures.current.clear();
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
    if (active) inputRef.current?.focus();
  }, [active, inputRef]);

  useEffect(() => {
    if (!active) return;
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
  }, [active, inputRef]);

  useEffect(() => () => {
    if (caretScrollFrame.current !== undefined) cancelAnimationFrame(caretScrollFrame.current);
    caretScrollFrame.current = undefined;
  }, [active]);

  function scheduleCaretScroll(editor: HTMLElement) {
    if (!active || caretScrollFrame.current !== undefined) return;
    caretScrollFrame.current = requestAnimationFrame(() => {
      caretScrollFrame.current = undefined;
      if (inputRef.current === editor) revealComposerCaret(editor);
    });
  }

  function readInput(editor: HTMLElement, inputType?: string) {
    scheduleCaretScroll(editor);
    const markers = new Set(Array.from(editor.querySelectorAll<HTMLElement>("[data-page-capture]"),
      node => node.dataset.pageCapture!));
    // The browser's own history decides which capture changed. Ordinary text
    // edits never detach pages, even if they remove the invisible marker.
    if (inputType === "historyUndo") {
      for (const id of pageCaptures.current) if (!markers.has(id)) onPageCaptureHistory(id, true);
    } else if (inputType === "historyRedo") {
      for (const id of markers) {
        if (pageCaptures.current.has(id)) continue;
        onPageCaptureHistory(id, false);
        const anchor = editor.querySelector(`[data-page-capture="${id}"]`);
        if (anchor) placeCaretAfter(anchor);
      }
    }
    pageCaptures.current = markers;
    onChange(readConversationDraft(editor));
    setOptionIndex(0);
    setMention(getToolMention(editor));
  }

  function selectTool(tool: SavedPrompt) {
    const editor = inputRef.current;
    if (!editor || !mention || composing.current) return;
    const range = getMentionRange(editor, mention.query);
    const selection = document.getSelection();
    if (!range || !selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
    if (tool.id === -1) {
      // A zero-width anchor replaces the mention in one native edit. Undo
      // restores the mention and removes the anchor. Redo restores that ID.
      const id = String(++nextCapture.current);
      const anchor = document.createElement("span");
      anchor.dataset.pageCapture = id;
      anchor.className = "conv-page-capture-anchor";
      anchor.contentEditable = "false";
      anchor.setAttribute("aria-hidden", "true");
      anchor.textContent = "\u2060";
      if (!runNativeEdit(() => document.execCommand("insertHTML", false, anchor.outerHTML))) return;
      const inserted = editor.querySelector(`[data-page-capture="${id}"]`);
      if (inserted) {
        placeCaretAfter(inserted);
        onCapturePages?.(id);
      }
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
    if (editor.contains(inserted)) placeCaretAfter(inserted);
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

  const inputHandlers: Pick<HTMLAttributes<HTMLDivElement>, "onPaste" | "onDrop" | "onInput" | "onCompositionStart" | "onCompositionEnd" | "onBlur" | "onKeyDown"> = {
    onPaste: (event) => {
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
    },
    onDrop: (event) => event.preventDefault(),
    onInput: (event) => {
      const input = event.nativeEvent as InputEvent;
      if (nativeEdit.current) return;
      if (input.isComposing || composing.current) {
        scheduleCaretScroll(event.currentTarget);
        return;
      }
      if (input.inputType === "insertText" && input.data === " ") {
        const typed = input.data;
        runNativeEdit(() => markdownShortcut(event.currentTarget, typed, true));
      }
      readInput(event.currentTarget, input.inputType);
    },
    onCompositionStart: () => { composing.current = true; },
    onCompositionEnd: (event) => { composing.current = false; readInput(event.currentTarget); },
    onBlur: () => setMention(undefined),
    onKeyDown: handleKeyDown,
  };

  return { canSend, listId, icon, open, matches, activeIndex, selectTool, inputHandlers };
}
