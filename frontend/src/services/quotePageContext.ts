import { canonicalPdfUrl, type PdfDocumentStore } from "./pdfDocumentStore";
import type { PersonalLibrary } from "./personalLibrary";
import { renderReaderFilePreviewBatch, type ReaderPreviewSource } from "./readerFilePreview";
import type { QuotePdfSource } from "../utils/quoteText";
import { personalWorkPrefix } from "./personalCatalogue";

export type QuotePageReference = QuotePdfSource & { pageNumber?: number | null };
export type HostedQuoteSources = Record<string, { url: string; revision?: string }>;
export type CurrentQuoteSource = QuotePdfSource & { source?: ReaderPreviewSource; revision?: string; blob?: Blob };
export type TransientQuotePage = { page: number; quote: string; text?: string; jpeg: string };
export type QuotePageRequest = { source: ReaderPreviewSource; revision?: string; blob?: Blob; page: number };

// Never infer a source from the currently visible page or a filename alone in the private library.
export function resolveQuotePage(ref: QuotePageReference, workId: string, library: PersonalLibrary,
  current?: CurrentQuoteSource, hosted?: HostedQuoteSources): QuotePageRequest | undefined {
  const page = ref.pageNumber;
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) return;
  if (ref.sourceAssociationId) {
    const snapshot = library.getSnapshot();
    const work = snapshot.catalogue.find(entry => personalWorkPrefix + entry.id === workId || entry.catalogueWorkId === workId);
    const file = work?.files.find(entry => entry.associationId === ref.sourceAssociationId);
    const source = file && snapshot.items.find(item => item.media === "pdf" && item.sourceId === file.sourceId && item.path === file.path);
    if (!source || !library.canReadPdf(source)) return;
    return { source, page, blob: current?.source === source ? current.blob : undefined };
  }
  if (!ref.sourcePdf) return;
  if (current?.sourcePdf === ref.sourcePdf && typeof current.source === "string") {
    return { source: canonicalPdfUrl(current.source), revision: current.revision, blob: current.blob, page };
  }
  const entry = hosted?.[ref.sourcePdf];
  if (entry) return { source: canonicalPdfUrl(entry.url), revision: entry.revision, page };
}

export async function renderQuotePage(request: QuotePageRequest, library: PersonalLibrary, store: PdfDocumentStore,
  signal: AbortSignal, longEdge: number, includeText = false) {
  let image: File | undefined;
  let text: string | undefined;
  await renderReaderFilePreviewBatch(request.source, library, signal, request.page, request.page, longEdge,
    () => {}, (_, file) => { image = file; }, store, request.revision, request.blob,
    includeText ? (_, value) => { text = value; } : undefined);
  signal.throwIfAborted();
  if (!image) return;
  return { image, text };
}

async function encodeJpeg(image: File, signal: AbortSignal) {
  // Keep the whole request below the existing 4 MiB chat endpoint limit.
  if (image.size > 512 * 1024) return;
  const bytes = new Uint8Array(await image.arrayBuffer());
  signal.throwIfAborted();
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}

export async function assembleQuotePages(candidates: { quote: string; ref: QuotePageReference }[], workId: string,
  library: PersonalLibrary, store: PdfDocumentStore, signal: AbortSignal, current?: CurrentQuoteSource, hosted?: HostedQuoteSources) {
  const result: TransientQuotePage[] = [];
  const seen: QuotePageRequest[] = [];
  // Bound the amount of automatic PDF disclosure and provider input per turn.
  for (const { quote, ref } of candidates) {
    signal.throwIfAborted();
    if (!quote.trim() || quote.length > 600) continue;
    const request = resolveQuotePage(ref, workId, library, current, hosted);
    if (!request || seen.some(item => item.source === request.source && item.page === request.page && item.revision === request.revision)) continue;
    seen.push(request);
    if (seen.length > 2) break;
    try {
      const rendered = await renderQuotePage(request, library, store, signal, 1600, true);
      if (!rendered) continue;
      const jpeg = await encodeJpeg(rendered.image, signal);
      if (jpeg) result.push({ page: request.page, quote, text: rendered.text, jpeg });
    } catch (error) {
      if (signal.aborted) throw error;
      // Optional evidence: the exact selected text remains authoritative.
    }
  }
  return result;
}
