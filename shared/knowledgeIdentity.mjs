import { containsReadingPage, hostedReadingRange } from "./readingRange.mjs";

// Page references are scoped to the owning reader/quote, not globally to a
// filename. Private association provenance takes precedence over a locator.
export const MAX_PAGE_ATTACHMENTS = 6;
const validSource = value => typeof value === "string" && value.length > 0 && value.length <= 1024;
const validOptionalSource = value => value === undefined || (typeof value === "string" && value.length <= 1024);

export function normalizePageAttachment(ref) {
  if (!ref || !Number.isSafeInteger(ref.pageNumber) || ref.pageNumber < 1 ||
      !validOptionalSource(ref.sourceAssociationId) || !validOptionalSource(ref.sourcePdf)) return null;
  if (validSource(ref.sourceAssociationId)) return { pageNumber: ref.pageNumber, sourceAssociationId: ref.sourceAssociationId };
  if (validSource(ref.sourcePdf)) return { pageNumber: ref.pageNumber, sourcePdf: ref.sourcePdf };
  return null;
}

export function sourcePageKey(ref) {
  const normalized = normalizePageAttachment(ref);
  if (!normalized) return null;
  return JSON.stringify([normalized.sourceAssociationId ? "association" : "hosted",
    normalized.sourceAssociationId ?? normalized.sourcePdf, normalized.pageNumber]);
}

// Translate nullable persisted quote coordinates at the wire boundary. A
// quote without a source remains a valid quote, but not a page attachment.
export function quotePageReference(quote) {
  return { pageNumber: quote.page_number, sourceAssociationId: quote.source_association_id ?? undefined,
    sourcePdf: quote.source_pdf ?? undefined };
}

// Preserve the persisted citation namespace: editing a turn must not renumber
// its citations, and old messages continue to use their database identities.
export function quoteTurnKey(entry, turn) {
  if (typeof entry.citation_key === "string" && /^t[0-9a-f]{32}$/.test(entry.citation_key)) return entry.citation_key;
  if (Number.isSafeInteger(entry.id) && entry.id > 0) return `m${entry.id}`;
  return `legacy${turn}`;
}

// Candidates have already been scoped to the owning Work. A filename and
// page identify a publication only if exactly one authored range matches.
export function hostedQuoteAssociation(candidates, filename, page) {
  if (!filename || !Number.isSafeInteger(page)) return undefined;
  const matches = candidates.filter(file => file.filename === filename &&
    containsReadingPage(hostedReadingRange(file), page));
  return matches.length === 1 ? matches[0] : undefined;
}
