/** Saved mark geometry is encoded relative to the page; painted underline thickness is not its hit height. */
export function savedMarkViewportBounds(mark: HTMLElement, overlayBounds: DOMRect) {
  const top = Number(mark.dataset.hitTop);
  const height = Number(mark.dataset.hitHeight);
  if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0 || !overlayBounds.height) return null;
  const rect = mark.getBoundingClientRect();
  return { left: rect.left, right: rect.right, top: overlayBounds.top + top * overlayBounds.height / 100,
    bottom: overlayBounds.top + (top + height) * overlayBounds.height / 100 };
}

export interface HighlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
  marker?: boolean;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeMergedSelectionRects(
  range: Range,
  container: HTMLElement,
  stageRect: DOMRect,
): {
  highlightRects: HighlightRect[];
  visibleBounds: { left: number; right: number; top: number; bottom: number } | null;
} {
  const maxRectHeight = Math.min(stageRect.height * 0.45, 240);
  const rawRects = Array.from(range.getClientRects()).filter(
    (rect) =>
      rect.width > 0.5 &&
      rect.height > 0.5 &&
      rect.height < maxRectHeight &&
      !(rect.height > rect.width * 6 && rect.height > 80),
  );
  if (rawRects.length === 0) {
    return { highlightRects: [], visibleBounds: null };
  }

  const sorted = [...rawRects].sort((a, b) => a.top - b.top || a.left - b.left);
  type RawLine = { rects: DOMRect[]; midY: number; height: number };
  const lines: RawLine[] = [];

  for (const rect of sorted) {
    const rectMidY = rect.top + rect.height / 2;
    let targetLine: RawLine | undefined;
    for (const line of lines) {
      const tolerance = Math.max(line.height, rect.height) * 0.55;
      if (Math.abs(rectMidY - line.midY) <= tolerance) {
        targetLine = line;
        break;
      }
      const lineTop = line.midY - line.height / 2;
      const lineBottom = line.midY + line.height / 2;
      const overlap = Math.min(lineBottom, rect.bottom) - Math.max(lineTop, rect.top);
      if (overlap > Math.min(line.height, rect.height) * 0.35) {
        targetLine = line;
        break;
      }
    }
    if (targetLine) {
      targetLine.rects.push(rect);
      targetLine.midY = median(targetLine.rects.map((item) => item.top + item.height / 2));
      targetLine.height = median(targetLine.rects.map((item) => item.height));
    } else {
      lines.push({ rects: [rect], midY: rectMidY, height: rect.height });
    }
  }

  type ViewportRect = { left: number; right: number; top: number; bottom: number };
  const mergedLines: ViewportRect[][] = [];

  for (const line of lines) {
    const lineTop = median(line.rects.map((item) => item.top)) - 1;
    const lineBottom = median(line.rects.map((item) => item.bottom)) + 1;
    const lineHeight = Math.max(lineBottom - lineTop, 8);
    const byLeft = [...line.rects].sort((a, b) => a.left - b.left);
    const segments: ViewportRect[] = [];

    for (const rect of byLeft) {
      const prev = segments[segments.length - 1];
      if (prev && rect.left - prev.right <= lineHeight * 1.1) {
        prev.right = Math.max(prev.right, rect.right);
      } else {
        segments.push({ left: rect.left, right: rect.right, top: lineTop, bottom: lineBottom });
      }
    }
    mergedLines.push(segments);
  }

  mergedLines.sort((a, b) => a[0].top - b[0].top);
  for (let index = 1; index < mergedLines.length; index++) {
    const prevLine = mergedLines[index - 1];
    const currLine = mergedLines[index];
    if (prevLine[0].bottom > currLine[0].top) {
      const mid = (prevLine[0].bottom + currLine[0].top) / 2;
      for (const seg of prevLine) seg.bottom = mid;
      for (const seg of currLine) seg.top = mid;
    }
  }

  // Derive temporary ink from the native range, never from the active
  // annotation ID. Only inspect saved decorations on the selected page(s).
  const ancestor = range.commonAncestorContainer;
  const element = ancestor instanceof Element ? ancestor : ancestor.parentElement;
  const page = element?.closest<HTMLElement>(".page[data-page-number]");
  const overlays = (page ?? container).querySelectorAll<HTMLElement>(".pdfjs-saved-highlight-underlines");
  const savedBounds: ViewportRect[] = [];
  for (const overlay of overlays) {
    if (!page && (!overlay.parentNode || !range.intersectsNode(overlay.parentNode))) continue;
    const bounds = overlay.getBoundingClientRect();
    if (!bounds.width || !bounds.height) continue;
    for (const mark of overlay.querySelectorAll<HTMLElement>("[data-highlight-id]")) {
      const rect = savedMarkViewportBounds(mark, bounds);
      if (rect) savedBounds.push(rect);
    }
  }

  const containerRect = container.getBoundingClientRect();
  const scrollLeft = container.scrollLeft;
  const scrollTop = container.scrollTop;
  const highlightRects: HighlightRect[] = [];
  const allViewportRects: ViewportRect[] = [];

  for (const segments of mergedLines) {
    for (const seg of segments) {
      const width = seg.right - seg.left;
      const height = seg.bottom - seg.top;
      if (width <= 0.5 || height <= 0.5) continue;
      allViewportRects.push(seg);
      highlightRects.push({
        left: seg.left - containerRect.left + scrollLeft,
        top: seg.top - containerRect.top + scrollTop,
        width,
        height,
        marker: savedBounds.some(mark =>
          Math.min(seg.right, mark.right) - Math.max(seg.left, mark.left) > .5 &&
          Math.min(seg.bottom, mark.bottom) - Math.max(seg.top, mark.top) >=
            Math.min(height, mark.bottom - mark.top) * .5),
      });
    }
  }

  const visible = allViewportRects.filter(
    (rect) => rect.bottom > stageRect.top && rect.top < stageRect.bottom,
  );
  const anchorRects = visible.length > 0 ? visible : allViewportRects;
  if (anchorRects.length === 0) {
    return { highlightRects, visibleBounds: null };
  }

  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const rect of anchorRects) {
    if (rect.left < left) left = rect.left;
    if (rect.right > right) right = rect.right;
    if (rect.top < top) top = rect.top;
    if (rect.bottom > bottom) bottom = rect.bottom;
  }

  return { highlightRects, visibleBounds: { left, right, top, bottom } };
}
