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

type TextFragment = { rect: DOMRect; line: number };

// A selection is contiguous in PDF.js reading order, including punctuation
// and whitespace. Keep one mark across ordinary justification gaps while
// respecting explicit line endings and large gutters in PDFs without them.
function mergeUnderlineFragments(fragments: readonly TextFragment[]): UnderlineSegment[] {
  const segments: UnderlineSegment[] = [];
  let baseline: TextFragment | undefined;
  for (const fragment of fragments) {
    const { rect, line } = fragment;
    const previous = segments.at(-1);
    const reference = baseline?.rect;
    if (previous && reference && baseline?.line === line) {
      const lineHeight = Math.max(reference.height, rect.height);
      const overlap = Math.min(rect.bottom, reference.bottom) - Math.max(rect.top, reference.top);
      const gap = Math.max(rect.left - previous.right, previous.left - rect.right, 0);
      if (overlap >= Math.min(reference.height, rect.height) * .55 &&
          Math.abs((rect.top + rect.bottom) - (reference.top + reference.bottom)) <= lineHeight * .65 &&
          gap <= lineHeight * 2) {
        previous.left = Math.min(previous.left, rect.left);
        previous.right = Math.max(previous.right, rect.right);
        if (rect.height > reference.height) {
          baseline = fragment;
          previous.top = rect.top;
          previous.bottom = rect.bottom;
          previous.height = rect.height;
        }
        continue;
      }
    }
    baseline = fragment;
    segments.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height });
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
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => node.nodeType === Node.TEXT_NODE || (node instanceof HTMLElement && node.tagName === "BR")
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
  });
  const runs: { node: Text; line: number }[] = [];
  const positions: { run: number; start: number; end: number }[] = [];
  let text = "";
  let line = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text)) { line++; continue; }
    const run = runs.length;
    runs.push({ node, line });
    let offset = 0;
    for (const character of node.data) {
      const normalized = normalizedCharacter(character);
      text += normalized;
      for (let i = 0; i < normalized.length; i++) positions.push({ run, start: offset, end: offset + character.length });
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
    // Use text-node ranges so Find wrappers never contribute ancestor boxes.
    // Include punctuation-only runs between the matched endpoints.
    const fragments: TextFragment[] = [];
    const range = document.createRange();
    for (let run = first.run; run <= last.run; run++) {
      const { node, line } = runs[run];
      range.setStart(node, run === first.run ? first.start : 0);
      range.setEnd(node, run === last.run ? last.end : node.length);
      for (const rect of range.getClientRects()) {
        if (rect.width >= .5 && rect.height >= .5) fragments.push({ rect, line });
      }
    }
    for (const segment of mergeUnderlineFragments(fragments)) {
      const mark = document.createElement("span");
      mark.dataset[datasetKey] = String(anchor.id);
      mark.dataset.hitHeight = String(100 * segment.height / bounds.height);
      mark.dataset.hitTop = String(100 * (segment.top - bounds.top) / bounds.height);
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

/** Project the active saved highlight into a separate, preference-colored marker.
 * Page-relative geometry keeps it aligned during scale changes. It is never an
 * annotation anchor and must not participate in saved-highlight hit testing. */
export function setSavedHighlightSelection(page: HTMLElement, highlightId?: number) {
  const overlay = page.querySelector<HTMLElement>(":scope > .pdfjs-saved-highlight-underlines");
  if (!overlay) return;
  overlay.querySelectorAll(":scope > [data-selection-marker]").forEach(mark => mark.remove());
  if (highlightId === undefined) return;
  const markers = document.createDocumentFragment();
  for (const mark of overlay.querySelectorAll<HTMLElement>(":scope > [data-highlight-id]")) {
    if (Number(mark.dataset.highlightId) !== highlightId) continue;
    const top = Number(mark.dataset.hitTop);
    const height = Number(mark.dataset.hitHeight);
    if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0) continue;
    const marker = document.createElement("span");
    marker.dataset.selectionMarker = "true";
    marker.style.left = mark.style.left;
    marker.style.width = mark.style.width;
    marker.style.top = `${top}%`;
    marker.style.blockSize = `${height}%`;
    markers.append(marker);
  }
  overlay.append(markers);
}

export function renderSavedHighlightUnderlines(page: HTMLElement, anchors: readonly SavedHighlightAnchor[], selectedId?: number) {
  renderPageUnderlines(page, anchors, "pdfjs-saved-highlight-underlines", "highlightId");
  setSavedHighlightSelection(page, selectedId);
}
