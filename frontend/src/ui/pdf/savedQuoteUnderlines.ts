import type { PdfHighlightAppearance } from "../../domain/pdf";

export interface SavedQuoteAnchor {
  id: number;
  page: number;
  text: string;
}

export interface SavedHighlightAnchor extends SavedQuoteAnchor, PdfHighlightAppearance {}

function normalizedCharacter(character: string) {
  return character.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, "");
}

export function normalizedPdfExcerpt(text: string) { return Array.from(text, normalizedCharacter).join(""); }

type UnderlineSegment = { left: number; right: number; top: number; bottom: number; height: number };

// PDF.js may split a single line into one text node per word, or into
// several fragments when Find is active. Bridge ordinary interword spacing
// only between consecutive fragments of this same matched quote. A stable
// baseline and a font-relative gap limit keep line/column breaks separate.
function mergeUnderlineFragments(rects: readonly DOMRect[]): UnderlineSegment[] {
  const segments: UnderlineSegment[] = [];
  for (const rect of rects) {
    const previous = segments[segments.length - 1];
    const height = previous ? Math.min(previous.height, rect.height) : rect.height;
    const gap = previous ? Math.max(rect.left - previous.right, previous.left - rect.right, 0) : Infinity;
    if (previous && Math.abs(rect.bottom - previous.bottom) <= height * 0.25 &&
        Math.min(rect.bottom, previous.bottom) - Math.max(rect.top, previous.top) >= height * 0.65 &&
        gap <= height * 0.85) {
      previous.left = Math.min(previous.left, rect.left);
      previous.right = Math.max(previous.right, rect.right);
    } else {
      segments.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height });
    }
  }
  return segments;
}

// The stored anchor contains a page and text, not character positions. Match
// against the actual rendered layer, refusing ambiguous occurrences. Never
// wrap or alter PDF.js text nodes (the Find controller owns those nodes).
function renderPageUnderlines(
  page: HTMLElement,
  anchors: readonly (SavedQuoteAnchor | SavedHighlightAnchor)[],
  className: string,
  datasetKey: "quoteId" | "highlightId",
) {
  page.querySelector(`:scope > .${className}`)?.remove();
  if (!anchors.length) return;
  const layer = page.querySelector<HTMLElement>(".textLayer");
  if (!layer || layer.hidden || !layer.getClientRects().length) return;
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  type Offset = { node: Text; start: number; end: number };
  const positions: Offset[] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const part = node as Text;
    let offset = 0;
    for (const character of part.data) {
      const normalized = normalizedCharacter(character);
      text += normalized;
      for (let i = 0; i < normalized.length; i++) positions.push({ node: part, start: offset, end: offset + character.length });
      offset += character.length;
    }
  }
  if (!text.length) return;
  const overlay = document.createElement("div");
  overlay.className = className;
  overlay.setAttribute("aria-hidden", "true");
  page.append(overlay);
  const bounds = overlay.getBoundingClientRect();
  if (!bounds.width || !bounds.height) { overlay.remove(); return; }
  const marks = document.createDocumentFragment();
  for (const anchor of anchors) {
    const target = normalizedPdfExcerpt(anchor.text);
    if (!target) continue;
    const start = text.indexOf(target);
    if (start < 0 || text.indexOf(target, start + 1) >= 0) continue;
    const first = positions[start], last = positions[start + target.length - 1];
    if (!first || !last) continue;
    // Select individual text nodes, not element boxes between the endpoints.
    // This avoids painting full-width ancestor spans when Find splits a span.
    const runs = new Map<Text, { start: number; end: number }>();
    for (let i = start; i < start + target.length; i++) {
      const position = positions[i];
      const run = runs.get(position.node);
      if (run) run.end = position.end;
      else runs.set(position.node, { start: position.start, end: position.end });
    }
    const fragments: DOMRect[] = [];
    for (const [node, offsets] of runs) {
      const range = document.createRange();
      range.setStart(node, offsets.start);
      range.setEnd(node, offsets.end);
      for (const rect of range.getClientRects()) {
        if (rect.width < .5 || rect.height < .5) continue;
        fragments.push(rect);
      }
    }
    for (const segment of mergeUnderlineFragments(fragments)) {
      const mark = document.createElement("span");
      mark.dataset[datasetKey] = String(anchor.id);
      mark.dataset.hitHeight = String(100 * segment.height / bounds.height);
      mark.style.left = `${100 * (segment.left - bounds.left) / bounds.width}%`;
      mark.style.top = `${100 * (segment.bottom - bounds.top - Math.min(1, segment.height / 10)) / bounds.height}%`;
      mark.style.width = `${100 * (segment.right - segment.left) / bounds.width}%`;
      if ("style" in anchor) {
        mark.dataset.style = anchor.style;
        if (anchor.color) mark.style.setProperty("--pdf-saved-highlight-color", anchor.color);
        if (anchor.style === "marker") {
          mark.style.top = `${100 * (segment.top - bounds.top) / bounds.height}%`;
          mark.style.blockSize = `${100 * (segment.bottom - segment.top) / bounds.height}%`;
        }
      }
      marks.append(mark);
    }
  }
  overlay.append(marks);
  if (!overlay.childElementCount) overlay.remove();
}

export function renderSavedQuoteUnderlines(page: HTMLElement, anchors: readonly SavedQuoteAnchor[], conversation = false) {
  renderPageUnderlines(
    page,
    anchors,
    conversation ? "pdfjs-conversation-underlines" : "pdfjs-saved-quote-underlines",
    "quoteId",
  );
}

export function renderSavedHighlightUnderlines(page: HTMLElement, anchors: readonly SavedHighlightAnchor[]) {
  renderPageUnderlines(page, anchors, "pdfjs-saved-highlight-underlines", "highlightId");
}
