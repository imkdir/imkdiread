import { sourcePageKey, type QuotePageReference } from "../../../shared/knowledgeIdentity.mjs";
export type { QuotePageReference, PageAttachment } from "../../../shared/knowledgeIdentity.mjs";
export function pageAttachmentKey(ref: QuotePageReference) {
  // Invalid historical references may still have a UI removal key, but are
  // never admitted as evidence or resolved to a physical document.
  return sourcePageKey(ref) ?? JSON.stringify(["invalid", ref.sourceAssociationId, ref.sourcePdf, ref.pageNumber]);
}
