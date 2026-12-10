export interface HighlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const EDGE_PUNCTUATION_RE = /^[\s"'“”‘’()[\]{}.,;:!?—–-]+|[\s"'“”‘’()[\]{}.,;:!?—–-]+$/g;
const CJK_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export function isSingleWordSelection(text: string): boolean {
  const cleaned = text.replace(/\s+/g, " ").trim().replace(EDGE_PUNCTUATION_RE, "");
  if (!cleaned || /\s/.test(cleaned) || !/\p{L}/u.test(cleaned)) return false;
  if (CJK_SCRIPT_RE.test(cleaned) && Array.from(cleaned).length > 8) return false;
  return true;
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
