export interface QuotePdfSource {
  sourcePdf?: string;
  sourceAssociationId?: string;
}
export interface QuoteSourceRecord {
  page_number?: number | null;
  source_pdf?: string | null;
  source_association_id?: string | null;
}
export type QuotePageReference = QuotePdfSource & { pageNumber?: number | null };
export type PageAttachment = QuotePdfSource & { pageNumber: number };
export const MAX_PAGE_ATTACHMENTS: 6;
export function normalizePageAttachment(ref: unknown): PageAttachment | null;
export function sourcePageKey(ref: unknown): string | null;
export function quoteTurnKey(entry: { id?: number; citation_key?: string | null }, turn: number): string;
export function quotePageReference(quote: QuoteSourceRecord): QuotePageReference;
export function hostedQuoteAssociation<T extends { filename: string; page_start: number; page_end: number | null }>(candidates: readonly T[], filename: string | null | undefined, page: unknown): T | undefined;
