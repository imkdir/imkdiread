import { canonicalPdfUrl, type PdfDocumentStore } from "./pdfDocumentStore";
import type { PersonalLibrary } from "./personalLibrary";
import { renderReaderFilePreviewBatch, type ReaderPreviewSource } from "./readerFilePreview";
import type { QuotePdfSource } from "../utils/quoteText";
import { personalWorkPrefix } from "./personalCatalogue";

export type QuotePageReference = QuotePdfSource & { pageNumber?: number | null };
export type PageAttachment = QuotePdfSource & { pageNumber: number };
export const MAX_PAGE_ATTACHMENTS = 6;
export function pageAttachmentKey(ref: QuotePageReference) {
  return JSON.stringify([ref.sourceAssociationId ? "association" : "hosted", ref.sourceAssociationId ?? ref.sourcePdf, ref.pageNumber]);
}
export function addPageAttachments(existing: PageAttachment[], incoming: PageAttachment[]) {
  const result = [...existing];
  for (const ref of incoming) if (Number.isSafeInteger(ref.pageNumber) && ref.pageNumber > 0 && (ref.sourceAssociationId || ref.sourcePdf) &&
      result.length < MAX_PAGE_ATTACHMENTS && !result.some(item => pageAttachmentKey(item) === pageAttachmentKey(ref))) result.push(ref);
  return result.length === existing.length ? existing : result;
}
export type HostedQuoteSources = Record<string, { url: string; revision?: string }>;
export type CurrentQuoteSource = QuotePdfSource & { source?: ReaderPreviewSource; revision?: string; blob?: Blob };
export type TransientQuotePage = { page: number; quote: string; sourcePdf?: string; sourceAssociationId?: string; text?: string; jpeg?: string };
export type QuotePageRequest = { source: ReaderPreviewSource; revision?: string; blob?: Blob; page: number };

// Never infer a source from the currently visible page or a filename alone in the private library.
export function resolveQuotePage(ref: QuotePageReference, workId: string, library: PersonalLibrary,
  current?: CurrentQuoteSource, hosted?: HostedQuoteSources): QuotePageRequest | undefined {
  const page = ref.pageNumber;
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) return;
  if (ref.sourceAssociationId) {
    if (current?.sourceAssociationId === ref.sourceAssociationId && current.source && typeof current.source !== "string" && !(current.source instanceof Blob) && library.canReadPdf(current.source)) {
      return { source: current.source, blob: current.blob, page };
    }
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

// A small, account-store-scoped memory cache bridges composer -> pending -> sent
// without storing JPEGs in the conversation or opening another PDF worker.
type ThumbnailEntry = { request: QuotePageRequest; task: Promise<File | undefined>; controller: AbortController; users: number; ready: boolean; expiresAt: number };
const thumbnailCache = new WeakMap<PdfDocumentStore, ThumbnailEntry[]>();
const sameRequest = (a: QuotePageRequest, b: QuotePageRequest) => a.source === b.source && a.page === b.page && a.revision === b.revision;
export function loadQuoteThumbnail(request: QuotePageRequest, library: PersonalLibrary, store: PdfDocumentStore,
  signal: AbortSignal, live?: () => Promise<File | undefined>): Promise<File | undefined> {
  signal.throwIfAborted();
  const entries = (thumbnailCache.get(store) ?? []).filter(entry => !entry.controller.signal.aborted && (!entry.ready || entry.expiresAt > Date.now()));
  thumbnailCache.set(store, entries);
  let entry = entries.find(item => sameRequest(item.request, request));
  if (!entry) {
    const controller = new AbortController();
    const fresh: ThumbnailEntry = { request, controller, users: 0, ready: false, expiresAt: 0,
      task: Promise.resolve(undefined) };
    fresh.task = (async () => {
      const file = await live?.().catch(() => undefined);
      controller.signal.throwIfAborted();
      return file ?? (await renderQuotePage(request, library, store, controller.signal, 320))?.image;
    })().then(file => {
      fresh.ready = true;
      fresh.expiresAt = file ? Date.now() + 30_000 : 0;
      // Bound the number of retained rasters; active borrows are never evicted.
      const retained = thumbnailCache.get(store);
      if (retained) {
        const idle = retained.filter(item => item.ready && !item.users);
        for (const expired of idle.slice(0, Math.max(0, idle.length - 24))) {
          const index = retained.indexOf(expired);
          if (index >= 0) retained.splice(index, 1);
        }
      }
      return file;
    }, error => { fresh.controller.abort(); throw error; });
    void fresh.task.catch(() => {});
    entries.push(fresh);
    entry = fresh;
  }
  const borrowed = entry;
  borrowed.users++;
  return new Promise((resolve, reject) => {
    let finished = false;
    const release = () => {
      if (finished) return false;
      finished = true;
      signal.removeEventListener("abort", cancel);
      borrowed.users--;
      if (!borrowed.users && !borrowed.ready) {
        // React moves the same attachment between composer and transcript in
        // one commit. Give the replacement a chance to borrow the raster.
        window.setTimeout(() => { if (!borrowed.users && !borrowed.ready) borrowed.controller.abort(); }, 0);
      }
      return true;
    };
    const cancel = () => { if (release()) reject(signal.reason); };
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    void borrowed.task.then(file => { if (release()) resolve(file); }, error => { if (release()) reject(error); });
  });
}

async function encodeJpeg(image: File, signal: AbortSignal) {
  // Six pages must fit the 4 MiB endpoint even after base64 expansion.
  const maxBytes = 300 * 1024;
  let encoded: Blob = image;
  if (image.size > maxBytes) {
    const bitmap = await createImageBitmap(image);
    const canvas = document.createElement("canvas");
    try {
      for (const edge of [1400, 1100, 850, 640]) {
        signal.throwIfAborted();
        const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .72));
        if (blob && blob.size <= maxBytes) { encoded = blob; break; }
      }
    } finally { bitmap.close(); canvas.width = canvas.height = 0; }
  }
  if (encoded.size > maxBytes) return;
  const bytes = new Uint8Array(await encoded.arrayBuffer());
  signal.throwIfAborted();
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}

export async function assembleQuotePages(candidates: { quote: string; ref: QuotePageReference }[], workId: string,
  library: PersonalLibrary, store: PdfDocumentStore, signal: AbortSignal, current?: CurrentQuoteSource, hosted?: HostedQuoteSources) {
  const seen: QuotePageRequest[] = [];
  const jobs: Promise<TransientQuotePage | undefined>[] = [];
  for (const { quote, ref } of candidates) {
    if (signal.aborted || jobs.length >= MAX_PAGE_ATTACHMENTS) break;
    if (quote.length > 600) continue;
    const request = resolveQuotePage(ref, workId, library, current, hosted);
    if (!request || seen.some(item => sameRequest(item, request))) continue;
    seen.push(request);
    // The existing raster admission lane bounds concurrent page work. Return
    // completed evidence even if another attachment hits the deadline.
    jobs.push((async () => {
      try {
        const rendered = await renderQuotePage(request, library, store, signal, 1600, true);
        if (!rendered) return;
        const jpeg = await encodeJpeg(rendered.image, signal).catch(() => undefined);
        if (jpeg || rendered.text) return { page: request.page, quote, sourcePdf: ref.sourceAssociationId ? undefined : ref.sourcePdf,
          sourceAssociationId: ref.sourceAssociationId, text: rendered.text, jpeg };
      } catch { /* Optional evidence must not prevent the text turn. */ }
    })());
  }
  return (await Promise.all(jobs)).filter((page): page is TransientQuotePage => page !== undefined);
}

export async function readAttachmentText(ref: PageAttachment, workId: string, library: PersonalLibrary, store: PdfDocumentStore, current?: CurrentQuoteSource, hosted?: HostedQuoteSources) {
  const request = resolveQuotePage(ref, workId, library, current, hosted);
  if (!request) return "";
  const lease = store.acquire({ ...request, library });
  try {
    const pdf = await lease.pdf;
    const page = await pdf.getPage(request.page);
    const content = await page.getTextContent();
    if (typeof request.source !== "string" && !(request.source instanceof Blob) && !library.canReadPdf(request.source)) return "";
    return content.items.map(item => "str" in item ? item.str + " " : "").join("");
  } finally { lease.release(); }
}
