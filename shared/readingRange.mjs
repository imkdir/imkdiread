// An authored association range uses inclusive PDF page coordinates. A null
// end means unspecified, not zero pages and not the physical document length.
export function isReadingRange(range) {
  return Number.isSafeInteger(range.start) && range.start >= 1 &&
    (range.end === null || (Number.isSafeInteger(range.end) && range.end >= range.start));
}

export function readingRangeLength(range) {
  return isReadingRange(range) && range.end !== null ? range.end - range.start + 1 : undefined;
}

export function readingRangeFromCount(start, count) {
  if (!Number.isSafeInteger(count) || count < 0) return undefined;
  const range = { start, end: count === 0 ? null : start + (count - 1) };
  return isReadingRange(range) ? range : undefined;
}

export function containsReadingPage(range, page) {
  return isReadingRange(range) && Number.isSafeInteger(page) && page >= range.start &&
    (range.end === null || page <= range.end);
}

// Open-ended associations can use a count measured from this particular PDF
// without writing that measurement back as authored File Info.
export function readerProgressRange(range, pdfPageCount) {
  if (!isReadingRange(range)) return undefined;
  if (range.end !== null) return range;
  if (Number.isSafeInteger(pdfPageCount) && pdfPageCount >= range.start) return { start: range.start, end: pdfPageCount };
  return undefined;
}

export function boundedReadingEnd(range) {
  return isReadingRange(range) && range.end !== null ? range.end : undefined;
}

// Adapt the existing hosted wire/SQL representation at its boundary.
export function hostedReadingRange(file) {
  return { start: file.page_start, end: file.page_end };
}
