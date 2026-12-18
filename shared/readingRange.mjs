// An authored association range uses inclusive PDF page coordinates. A null
// end means unspecified, not zero pages and not the physical document length.
export function isReadingRange(range) {
  return Number.isSafeInteger(range.start) && range.start >= 1 &&
    (range.end === null || (Number.isSafeInteger(range.end) && range.end >= range.start));
}

export function readingRangeLength(range) {
  return isReadingRange(range) && range.end !== null ? range.end - range.start + 1 : undefined;
}

export function containsReadingPage(range, page) {
  return isReadingRange(range) && Number.isSafeInteger(page) && page >= range.start &&
    (range.end === null || page <= range.end);
}

// A measured length bounds progress even when File Info claims a later page.
// Preserve a shorter authored range; do not rewrite the association here.
export function readerProgressRange(range, pdfPageCount) {
  if (!isReadingRange(range)) return undefined;
  if (!Number.isSafeInteger(pdfPageCount) || pdfPageCount < 1) return range.end === null ? undefined : range;
  if (pdfPageCount < range.start) return undefined;
  return { start: range.start, end: Math.min(range.end ?? pdfPageCount, pdfPageCount) };
}

export function boundedReadingEnd(range) {
  return isReadingRange(range) && range.end !== null ? range.end : undefined;
}

// Adapt the existing hosted wire/SQL representation at its boundary.
export function hostedReadingRange(file) {
  return { start: file.page_start, end: file.page_end };
}
