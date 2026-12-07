import { normalizeQuoteText } from "../../utils/quoteText";
import type { SavedQuoteAnchor } from "./savedQuoteUnderlines";

type Position = { node: Text; start: number; end: number };

// Preserve punctuation and whitespace, including layout-implied word gaps.
// Unlike underline matching, this index must never erase a separator between
// two quotes. Find may split one PDF text span into multiple DOM text nodes.
function pageIndex(layer: HTMLElement) {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => node.nodeType === Node.TEXT_NODE || (node instanceof Element && node.tagName === "BR")
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
  });
  const positions: (Position | null)[] = [];
  let text = "";
  let previous: Text | undefined;
  let breakBefore = false;
  const append = (character: string, position: Position | null) => {
    const value = /\s/u.test(character) ? " " : character;
    if (value === " " && (!text || text.endsWith(" "))) return;
    text += value;
    for (let i = 0; i < value.length; i++) positions.push(position);
  };
  const edge = (node: Text, end: boolean) => {
    const range = document.createRange();
    range.setStart(node, end ? Math.max(0, node.length - 1) : 0);
    range.setEnd(node, end ? node.length : Math.min(1, node.length));
    return range.getBoundingClientRect();
  };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element) { breakBefore = true; continue; }
    const part = node as Text;
    if (!part.length || part.parentElement?.closest(".endOfContent")) continue;
    if (previous && !/\s$/u.test(previous.data) && !/^\s/u.test(part.data)) {
      if (breakBefore) append(" ", null);
      else if (previous.parentElement?.closest(".textLayer > span") !== part.parentElement?.closest(".textLayer > span")) {
        const a = edge(previous, true), b = edge(part, false);
        const gap = Math.max(b.left - a.right, a.left - b.right, 0);
        // Treat uncertain or visibly separated fragments as separated, never
        // join across a line/column break simply because DOM text lacks spaces.
        if (!a.height || !b.height || Math.abs(a.bottom - b.bottom) > Math.min(a.height, b.height) * .25 || gap > .5) append(" ", null);
      }
    }
    let offset = 0;
    for (const character of part.data) {
      append(character, { node: part, start: offset, end: offset + character.length });
      offset += character.length;
    }
    previous = part;
    breakBefore = false;
  }
  return { text, positions };
}

function comparePoint(range: Range, node: Text, offset: number, end: boolean) {
  const point = document.createRange();
  point.setStart(node, offset); point.collapse(true);
  const boundary = range.cloneRange(); boundary.collapse(!end);
  return point.compareBoundaryPoints(Range.START_TO_START, boundary);
}

export function resolveQuoteExtension(range: Range, layer: HTMLElement, anchors: readonly SavedQuoteAnchor[]) {
  if (!anchors.length || !layer.contains(range.startContainer) || !layer.contains(range.endContainer)) return undefined;
  const { text, positions } = pageIndex(layer);
  let start = -1, end = -1;
  const intersecting = new Map<Text, boolean>();
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    if (p && !intersecting.has(p.node)) intersecting.set(p.node, range.intersectsNode(p.node));
    if (p && intersecting.get(p.node) && comparePoint(range, p.node, p.end, false) > 0 && comparePoint(range, p.node, p.start, true) < 0) {
      if (start < 0) start = i;
      end = i + 1;
    }
  }
  if (start < 0) return undefined;
  // Keep actual selected whitespace in the interval; do not trim before testing.
  const matches: { anchor: SavedQuoteAnchor; start: number; end: number }[] = [];
  for (const anchor of anchors) {
    const target = normalizeQuoteText(anchor.text).replace(/\s+/gu, " ");
    if (!target) continue;
    const first = text.indexOf(target);
    if (first < 0) {
      // Legacy underlines normalize punctuation and case. If such an anchor
      // might intersect the selection, refuse an unsafe duplicate/update.
      const loose = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, "");
      const looseTarget = loose(anchor.text);
      if (looseTarget) {
        const before = loose(text.slice(0, start)).length;
        const after = loose(text.slice(0, end)).length;
        const loosePage = loose(text);
        for (let i = loosePage.indexOf(looseTarget); i >= 0; i = loosePage.indexOf(looseTarget, i + 1)) {
          if (i < after && i + looseTarget.length > before) return { error: "The existing quote cannot be located precisely. Edit it from Quotes instead." } as const;
        }
      }
      continue;
    }
    const last = first + target.length;
    if (text.indexOf(target, first + 1) !== -1) {
      for (let i = first; i >= 0; i = text.indexOf(target, i + 1)) {
        if (i <= end && i + target.length >= start) return { error: "This quote occurs more than once on the page. Edit it from Quotes instead." } as const;
      }
      continue;
    }
    if (first <= end && last >= start) matches.push({ anchor, start: first, end: last });
  }
  if (!matches.length) return undefined;
  if (matches.length !== 1) return { error: "This selection touches multiple saved quotes. Edit them separately in Quotes to preserve their conversations." } as const;
  const match = matches[0];
  const mergedStart = Math.min(start, match.start), mergedEnd = Math.max(end, match.end);
  // A union wholly inside the saved quote must not rewrite its original text.
  const quote = mergedStart === match.start && mergedEnd === match.end ? match.anchor.text : normalizeQuoteText(text.slice(mergedStart, match.start) + match.anchor.text + text.slice(match.end, mergedEnd));
  return { quote, quoteId: match.anchor.id } as const;
}
