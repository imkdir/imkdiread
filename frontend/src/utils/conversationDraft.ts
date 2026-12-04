export type ConversationDraft = (string | number)[];

export function readConversationDraft(root: ParentNode): ConversationDraft {
  const draft: ConversationDraft = [];
  function append(text: string) {
    if (!text) return;
    const last = draft.at(-1);
    if (typeof last === "string") draft[draft.length - 1] = last + text;
    else draft.push(text);
  }
  function visit(parent: ParentNode) {
    for (const node of parent.childNodes) {
      if (node instanceof Text) {
        append(node.data.replace(/\u00a0/g, " "));
      } else if (node instanceof HTMLElement) {
        if (node.dataset.toolId) {
          draft.push(Number(node.dataset.toolId));
        } else if (node.tagName === "BR") {
          if (node.nextSibling) append("\n");
        } else {
          if (/^(DIV|P)$/.test(node.tagName) && draft.length && !String(draft.at(-1)).endsWith("\n")) {
            append("\n");
          }
          visit(node);
        }
      }
    }
  }
  visit(root);
  return draft;
}

export function getDraftText(draft: ConversationDraft) {
  return draft.filter((part) => typeof part === "string").join("");
}

export function getComposerSelection(editor: HTMLElement) {
  const selection = editor.ownerDocument.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (editor.contains(range.startContainer) && editor.contains(range.endContainer)) return range;
}

export function getToolMention(editor: HTMLElement) {
  const caret = getComposerSelection(editor);
  if (!caret?.collapsed) return;
  const prefix = caret.cloneRange();
  prefix.setStart(editor, 0);
  const draft = readConversationDraft(prefix.cloneContents());
  const text = draft.at(-1);
  if (typeof text !== "string") return;
  const match = /(?:^|\s)@([^@\r\n]*)$/.exec(text);
  if (!match || /^\s/.test(match[1])) return;
  const query = match[1];
  return { query, key: JSON.stringify([...draft.slice(0, -1), text.slice(0, -query.length - 1)]) };
}

export function getMentionRange(editor: HTMLElement, query: string) {
  const caret = getComposerSelection(editor);
  if (!caret?.collapsed) return;
  const walker = editor.ownerDocument.createTreeWalker(editor, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => node.parentElement?.closest("[data-tool-id]")
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT,
  });
  let remaining = query.length + 1;
  const beforeCaret: { node: Text; length: number }[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node === caret.startContainer) {
      beforeCaret.push({ node, length: caret.startOffset });
      break;
    }
    if (caret.comparePoint(node, node.length) > 0) break;
    beforeCaret.push({ node, length: node.length });
  }

  for (const { node, length } of beforeCaret.reverse()) {
    if (remaining <= length) {
      const range = caret.cloneRange();
      range.setStart(node, length - remaining);
      return range;
    }
    remaining -= length;
  }
}

export function getAdjacentTool(editor: HTMLElement, backward: boolean) {
  const caret = getComposerSelection(editor);
  if (!caret?.collapsed) return;
  const parent = caret.startContainer instanceof HTMLElement ? caret.startContainer : caret.startContainer.parentElement;
  const containingToken = parent?.closest("[data-tool-id]");
  if (containingToken && editor.contains(containingToken)) return containingToken;
  for (const token of editor.querySelectorAll("[data-tool-id]")) {
    const gap = editor.ownerDocument.createRange();
    gap.selectNode(token);
    gap.collapse(!backward);
    const order = caret.compareBoundaryPoints(Range.START_TO_START, gap);
    if (backward ? order < 0 : order > 0) continue;
    if (backward) gap.setEnd(caret.startContainer, caret.startOffset);
    else gap.setStart(caret.startContainer, caret.startOffset);
    const between = gap.cloneContents();
    if (!readConversationDraft(between).length && !between.querySelector("br, div, p")) {
      return token;
    }
  }
}

export function canSendConversationDraft(draft: ConversationDraft, availableTools: readonly { id: number }[]) {
  const tokens = draft.filter((part): part is number => typeof part === "number");
  return tokens.every(id => availableTools.some(tool => tool.id === id)) &&
    Boolean(getDraftText(draft).trim() || tokens.length);
}
