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

export function boundedReadingEnd(range) {
  return isReadingRange(range) && range.end !== null ? range.end : undefined;
}

// Adapt the existing hosted wire/SQL representation at its boundary.
export function hostedReadingRange(file) {
  return { start: file.page_start, end: file.page_end };
}
