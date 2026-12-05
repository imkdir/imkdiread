export interface SavedQuoteAnchor {
  id: number;
  page: number;
  text: string;
}

function normalizedCharacter(character: string) {
  return character.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, "");
}

// The stored anchor contains a page and text, not character positions. Match
// against the actual rendered layer, refusing ambiguous occurrences. Never
// wrap or alter PDF.js text nodes (the Find controller owns those nodes).
export function renderSavedQuoteUnderlines(page: HTMLElement, anchors: readonly SavedQuoteAnchor[]) {
  page.querySelector(":scope > .pdfjs-saved-quote-underlines")?.remove();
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
  overlay.className = "pdfjs-saved-quote-underlines";
  overlay.setAttribute("aria-hidden", "true");
  page.append(overlay);
  const bounds = overlay.getBoundingClientRect();
  if (!bounds.width || !bounds.height) { overlay.remove(); return; }
  const marks = document.createDocumentFragment();
  for (const anchor of anchors) {
    const target = Array.from(anchor.text, normalizedCharacter).join("");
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
    for (const [node, offsets] of runs) {
      const range = document.createRange();
      range.setStart(node, offsets.start);
      range.setEnd(node, offsets.end);
      for (const rect of range.getClientRects()) {
        if (rect.width < .5 || rect.height < .5) continue;
        const mark = document.createElement("span");
        mark.style.left = `${100 * (rect.left - bounds.left) / bounds.width}%`;
        mark.style.top = `${100 * (rect.bottom - bounds.top - Math.min(1, rect.height / 10)) / bounds.height}%`;
        mark.style.width = `${100 * rect.width / bounds.width}%`;
        marks.append(mark);
      }
    }
  }
  overlay.append(marks);
  if (!overlay.childElementCount) overlay.remove();
}
