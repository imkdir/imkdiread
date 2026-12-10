import { getComposerSelection, type ConversationDraft } from "../../utils/conversationDraft";

// The browser owns editing, selection, undo and list numbering. Markdown is
// the wire format, not a second editable DOM that must be reconciled per key.
export function markdownShortcut(editor: HTMLElement, typed: string, alreadyInserted = false) {
  const caret = getComposerSelection(editor);
  if (!caret?.collapsed) return false;
  const parent = caret.startContainer instanceof HTMLElement ? caret.startContainer : caret.startContainer.parentElement;
  if (parent?.closest("blockquote, li, [data-tool-id]")) return false;
  const block = parent?.closest("div, p");
  const owner = block && editor.contains(block) ? block : editor;
  const prefix = caret.cloneRange();
  prefix.setStart(owner, 0);
  // Native outdent can leave an unwrapped line after a top-level block or BR.
  // Start the shortcut prefix at that line, not the beginning of the editor.
  for (const [index, child] of Array.from(owner.childNodes).entries()) {
    if (caret.comparePoint(owner, index + 1) > 0) break;
    if (child instanceof HTMLElement && /^(BR|DIV|P|OL|UL|BLOCKQUOTE)$/.test(child.tagName)) prefix.setStartAfter(child);
  }
  if (prefix.cloneContents().querySelector("[data-tool-id], br, div, p, ol, ul, blockquote")) return false;
  const text = (prefix.toString() + (alreadyInserted ? "" : typed)).replace(/\u00a0/g, " ");
  const quote = text === "> ";
  const bullet = /^[-+*] $/.test(text);
  const ordered = /^\d{1,9}[.)] $/.test(text);
  if (!quote && !bullet && !ordered) return false;
  const command = quote ? "formatBlock" : ordered ? "insertOrderedList" : "insertUnorderedList";
  if (!document.queryCommandSupported(command)) return false;
  const selection = editor.ownerDocument.getSelection();
  if (!selection) return false;
  // Remove only the literal marker at the current caret, using native edit
  // commands. Formatting can move the selection (notably insertOrderedList),
  // so deleting after formatting could leave the marker in the list item.
  const expected = alreadyInserted ? text : text.slice(0, -typed.length);
  if (expected.length) {
    selection.removeAllRanges();
    selection.addRange(prefix);
    if (!document.execCommand("delete")) return false;
  }
  if (!document.execCommand(command, false, quote ? "blockquote" : undefined)) {
    if (expected.length) document.execCommand("insertText", false, expected);
    return false;
  }
  const next = getComposerSelection(editor);
  if (!next) return true;
  const element = next.startContainer instanceof HTMLElement ? next.startContainer : next.startContainer.parentElement;
  const formatted = element?.closest(quote ? "blockquote" : "li");
  if (!formatted || !editor.contains(formatted)) return true;
  if (ordered) {
    const list = formatted.closest("ol");
    const start = Number.parseInt(text, 10);
    if (list && list.children.length === 1 && start !== 1) list.start = start;
  }
  return true;
}

// Backspace at a formatting boundary is an outdent, not a character deletion.
// Native commands keep the edit on the browser's undo stack. In particular,
// never rebuild the editor or move its child nodes to exit a formatted block.
export function markdownBackspace(editor: HTMLElement) {
  const caret = getComposerSelection(editor);
  if (!caret?.collapsed) return false;
  const parent = caret.startContainer instanceof HTMLElement ? caret.startContainer : caret.startContainer.parentElement;
  if (!parent || parent.closest("[data-tool-id]")) return false;
  const owner = parent.closest<HTMLElement>("li, blockquote");
  if (!owner || !editor.contains(owner)) return false;
  const prefix = caret.cloneRange();
  prefix.setStart(owner, 0);
  const before = prefix.cloneContents();
  const atStart = !before.textContent && !before.querySelector("br, [data-tool-id]");
  const isList = owner.tagName === "LI";
  const row = parent.closest<HTMLElement>("div, p");
  const emptyRow = row && owner.contains(row) && !row.textContent && !row.querySelector("[data-tool-id]");
  // A continued quote may be represented by sibling blockquotes, nested
  // paragraphs, or a soft break. Only a genuinely empty line exits mid-block.
  const suffix = caret.cloneRange();
  suffix.setEnd(owner, owner.childNodes.length);
  const after = suffix.cloneContents();
  const lastLeaf = (node: Node): Node => node.lastChild ? lastLeaf(node.lastChild) : node;
  const firstLeaf = (node: Node): Node => node.firstChild ? firstLeaf(node.firstChild) : node;
  const endsInBreak = before.lastChild && lastLeaf(before).nodeName === "BR";
  const startsWithBreak = after.firstChild && firstLeaf(after).nodeName === "BR";
  const emptySoftLine = endsInBreak && (!after.childNodes.length || startsWithBreak);
  // With white-space: pre-wrap, a native soft break can be a literal LF
  // in a text node (including the extra terminal LF used as a caret host).
  // Range.textContent retains that LF; a BR-only check misses this case.
  const emptyTextLine = !before.querySelector("[data-tool-id]") &&
    !after.querySelector("[data-tool-id]") &&
    (before.textContent ?? "").endsWith("\n") &&
    (!(after.textContent ?? "") || (after.textContent ?? "").startsWith("\n"));
  const emptyOwner = !owner.textContent && !owner.querySelector("[data-tool-id]");
  if (isList ? !atStart : !atStart && !emptyRow && !emptySoftLine && !emptyTextLine) return false;
  const doc = editor.ownerDocument;
  const selection = doc.getSelection();
  if (!selection) return false;
  if (isList) return doc.execCommand("outdent");

  // Enter can create adjacent quote elements that are visually one block.
  // At the beginning of that block, unwrap the whole passage. At an empty
  // continuation, unwrap only the current line, leaving preceding text quoted.
  const previousQuote = owner.previousSibling instanceof HTMLElement && owner.previousSibling.tagName === "BLOCKQUOTE";
  if (atStart && !emptyOwner && previousQuote) return false;
  if (atStart && !emptyOwner && !previousQuote) {
    let last = owner;
    while (last.nextSibling instanceof HTMLElement && last.nextSibling.tagName === "BLOCKQUOTE") last = last.nextSibling;
    const simple = last === owner && !owner.querySelector("div, p, ol, ul, blockquote");
    if (simple) return doc.execCommand("formatBlock", false, "div");
    const whole = doc.createRange();
    whole.setStart(owner, 0);
    whole.setEnd(last, last.childNodes.length);
    selection.removeAllRanges();
    selection.addRange(whole);
    const changed = doc.execCommand("outdent");
    if (changed) selection.collapseToStart();
    else { selection.removeAllRanges(); selection.addRange(caret); }
    return changed;
  }
  if (emptyOwner && !owner.querySelector("div, p, ol, ul, blockquote")) return doc.execCommand("formatBlock", false, "div");
  // Native outdent can leave the caret on the preceding quoted text even
  // when it has successfully emitted an ordinary line. Track the affected
  // sibling interval and move the caret into that line, not back into the quote.
  const container = owner.parentNode;
  const previous = owner.previousSibling;
  const following = owner.nextSibling;
  if (emptyTextLine && caret.startContainer instanceof Text && caret.startOffset > 0 &&
      caret.startContainer.data[caret.startOffset - 1] === "\n") {
    // In a single text node, outdent can otherwise extract the first visual
    // line instead of the blank one. Convert the preceding LF to a native
    // paragraph boundary before outdenting, without reconstructing the DOM.
    const boundary = caret.cloneRange();
    boundary.setStart(caret.startContainer, caret.startOffset - 1);
    selection.removeAllRanges();
    selection.addRange(boundary);
    if (!doc.execCommand("insertParagraph")) {
      selection.removeAllRanges();
      selection.addRange(caret);
      return false;
    }
  }
  const changed = doc.execCommand("outdent");
  if (!changed || !container) return changed;
  const anchor = selection.anchorNode;
  const anchorElement = anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
  if (!anchorElement?.closest("blockquote")) return true;
  for (let node = previous?.parentNode === container ? previous.nextSibling : container.firstChild;
       node && node !== following; node = node.nextSibling) {
    if (!(node instanceof HTMLElement) || node.closest("blockquote")) continue;
    if (node.tagName === "BR") {
      selection.collapse(container, Array.prototype.indexOf.call(container.childNodes, node));
      break;
    }
    if (/^(DIV|P)$/.test(node.tagName) && !node.textContent && !node.querySelector("[data-tool-id]")) {
      selection.collapse(node, 0);
      break;
    }
  }
  return true;
}

// Restore the draft only when its owner replaces the value (e.g. reset or
// restoration). Ordinary DOM edits are never rehydrated.
export function restoreComposerDraft(editor: HTMLElement, draft: ConversationDraft, tool: (id: number) => HTMLElement) {
  const lines: ConversationDraft[] = [[]];
  for (const part of draft) {
    if (typeof part === "number") { lines.at(-1)!.push(part); continue; }
    part.split("\n").forEach((text, index) => {
      if (index) lines.push([]);
      if (text) lines.at(-1)!.push(text);
    });
  }
  const fragment = editor.ownerDocument.createDocumentFragment();
  for (const line of lines) {
    const first = typeof line[0] === "string" ? line[0] : "";
    const match = /^(> |[-+*] |\d{1,9}[.)] )/.exec(first);
    const kind = match ? (match[0].startsWith(">") ? "BLOCKQUOTE" : /^\d/.test(match[0]) ? "OL" : "UL") : null;
    const body = match ? [first.slice(match[0].length), ...line.slice(1)] : line;
    const row = editor.ownerDocument.createElement(kind === "OL" || kind === "UL" ? "li" : "div");
    for (const part of body) {
      if (typeof part === "number") row.append(tool(part));
      else if (part) row.append(part);
    }
    if (!row.childNodes.length) row.append(editor.ownerDocument.createElement("br"));
    if (kind) {
      let group = fragment.lastElementChild;
      if (!group || group.tagName !== kind) {
        group = editor.ownerDocument.createElement(kind.toLowerCase());
        if (group instanceof HTMLOListElement) group.start = Number.parseInt(match![0], 10);
        fragment.append(group);
      }
      group.append(row);
    } else {
      fragment.append(row);
    }
  }
  editor.replaceChildren(fragment);
}
