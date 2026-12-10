export type ConversationDraft = (string | number)[];

export function readConversationDraft(root: ParentNode): ConversationDraft {
  type Line = ConversationDraft;
  const blockTags = /^(DIV|P|BLOCKQUOTE|UL|OL|LI)$/;
  function append(line: Line, part: string | number) {
    if (part === "") return;
    const last = line.at(-1);
    if (typeof last === "string" && typeof part === "string") line[line.length - 1] = last + part;
    else line.push(part);
  }
  function prefixed(line: Line, prefix: string): Line {
    const next: Line = [prefix];
    line.forEach(part => append(next, part));
    return next;
  }
  function block(element: HTMLElement): Line[] {
    if (element.tagName === "BLOCKQUOTE") return lines(element).map(line => prefixed(line, "> "));
    if (element.tagName === "OL" || element.tagName === "UL") {
      const ordered = element instanceof HTMLOListElement;
      let index = ordered ? element.start : 1;
      return Array.from(element.children).filter(child => child.tagName === "LI").flatMap(child => {
        const content = lines(child);
        const marker = ordered ? `${index++}. ` : "- ";
        return content.map((line, i) => prefixed(line, i === 0 ? marker : " ".repeat(marker.length)));
      });
    }
    return lines(element);
  }
  function lines(parent: ParentNode): Line[] {
    const result: Line[] = [];
    let line: Line = [];
    let inline = false;
    const flush = () => { result.push(line); line = []; inline = false; };
    for (const node of parent.childNodes) {
      if (node instanceof Text) {
        const parts = node.data.replace(/\u00a0/g, " ").split("\n");
        // A native soft break at the end of a quote uses a final LF as a
        // caret/line-ending placeholder, just like a trailing BR. Outdenting
        // that line can leave the LF behind; do not resurrect it as an extra
        // empty quoted paragraph when the draft is restored.
        if (parent instanceof HTMLElement && parent.tagName === "BLOCKQUOTE" &&
            node === parent.lastChild && parts.length > 1 && parts.at(-1) === "") parts.pop();
        parts.forEach((part, index) => {
          if (index) flush();
          append(line, part);
          inline = true;
        });
      } else if (node instanceof HTMLElement) {
        if (node.hasAttribute("data-page-capture")) continue;
        if (node.dataset.toolId) { append(line, Number(node.dataset.toolId)); inline = true; }
        else if (node.tagName === "BR") {
          // A final BR within a text line is its caret placeholder. Native
          // outdent can also leave a bare BR after a block: that is an empty
          // ordinary paragraph, and must survive draft serialization.
          if (node.nextSibling || (!inline && node.previousSibling instanceof HTMLElement && blockTags.test(node.previousSibling.tagName))) flush();
        } else if (blockTags.test(node.tagName)) {
          if (inline) flush();
          result.push(...block(node));
        } else {
          const nested = lines(node);
          nested.forEach((parts, index) => {
            if (index) flush();
            parts.forEach(part => append(line, part));
            inline = true;
          });
        }
      }
    }
    if (inline || !result.length) flush();
    return result;
  }
  const draft: ConversationDraft = [];
  lines(root).forEach((line, index) => {
    if (index) append(draft, "\n");
    line.forEach(part => append(draft, part));
  });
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
    acceptNode: (node) => node.parentElement?.closest("[data-tool-id], [data-page-capture]")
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
    if (!readConversationDraft(between).length && !between.querySelector("br, div, p, blockquote, ul, ol, li")) {
      return token;
    }
  }
}

export function canSendConversationDraft(draft: ConversationDraft, availableTools: readonly { id: number }[]) {
  const tokens = draft.filter((part): part is number => typeof part === "number");
  return tokens.every(id => availableTools.some(tool => tool.id === id)) &&
    Boolean(getDraftText(draft).replace(/^(?:>\s*|[-+*] +|\d{1,9}[.)] +)+/gm, "").trim() || tokens.length);
}
