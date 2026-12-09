import { canonicalPdfUrl, type PdfDocumentStore } from "./pdfDocumentStore";
import type { PersonalLibrary } from "./personalLibrary";
import { abortable, renderReaderFilePreviewBatch, type ReaderPreviewSource } from "./readerFilePreview";
import { MAX_PAGE_ATTACHMENTS, normalizePageAttachment, sourcePageKey, type QuotePdfSource, type QuotePageReference, type PageAttachment } from "../../../shared/knowledgeIdentity.mjs";
import { readerIdentity } from "../../../shared/readerIdentity.mjs";

export type { QuotePageReference, PageAttachment } from "../../../shared/knowledgeIdentity.mjs";
export { MAX_PAGE_ATTACHMENTS } from "../../../shared/knowledgeIdentity.mjs";
export function pageAttachmentKey(ref: QuotePageReference) {
  // Invalid historical references may still have a UI removal key, but are
  // never admitted as evidence or resolved to a physical document.
  return sourcePageKey(ref) ?? JSON.stringify(["invalid", ref.sourceAssociationId, ref.sourcePdf, ref.pageNumber]);
}
export function addPageAttachments(existing: PageAttachment[], incoming: PageAttachment[]) {
  const result = [...existing];
  const keys = new Set(existing.map(sourcePageKey).filter(Boolean));
  for (const ref of incoming) {
    if (result.length >= MAX_PAGE_ATTACHMENTS) break;
    const normalized = normalizePageAttachment(ref);
    const key = sourcePageKey(normalized);
    if (!normalized || !key || keys.has(key)) continue;
    keys.add(key);
    result.push(normalized);
  }
  return result.length === existing.length ? existing : result;
}
export type HostedQuoteSources = Record<string, { url: string; revision?: string }>;
export type CurrentQuoteSource = QuotePdfSource & { source?: ReaderPreviewSource; revision?: string; blob?: Blob };
export type TransientQuotePage = { page: number; quote: string; sourcePdf?: string; sourceAssociationId?: string; text: string };
export type QuotePageRequest = { source: ReaderPreviewSource; revision?: string; blob?: Blob; page: number };

// Never infer a source from the currently visible page or a filename alone in the private library.
export function resolveQuotePage(ref: QuotePageReference, workId: string, library: PersonalLibrary,
  current?: CurrentQuoteSource, hosted?: HostedQuoteSources): QuotePageRequest | undefined {
  const normalized = normalizePageAttachment(ref);
  if (!normalized) return;
  ref = normalized;
  const page = normalized.pageNumber;
  if (ref.sourceAssociationId) {
    if (current?.sourceAssociationId === ref.sourceAssociationId && current.source && typeof current.source !== "string" && !(current.source instanceof Blob) && library.canReadPdf(current.source)) {
      return { source: current.source, blob: current.blob, page };
    }
    const snapshot = library.getSnapshot();
    const owner = readerIdentity(workId);
    const matches = snapshot.catalogue.filter(entry => owner.kind === "membership"
      ? entry.id === owner.membershipId : entry.catalogueWorkId === owner.workId)
      .flatMap(entry => entry.files.filter(file => file.associationId === ref.sourceAssociationId));
    const file = matches.length === 1 ? matches[0] : undefined;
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

async function renderQuoteThumbnail(request: QuotePageRequest, library: PersonalLibrary, store: PdfDocumentStore, signal: AbortSignal) {
  let image: File | undefined;
  await renderReaderFilePreviewBatch(request.source, library, signal, request.page, request.page, 320,
    () => {}, (_, file) => { image = file; }, store, request.revision, request.blob);
  signal.throwIfAborted();
  return image;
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
      return file ?? await renderQuoteThumbnail(request, library, store, controller.signal);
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
    // Source extraction does not wait for raster admission or image encoding.
    jobs.push((async () => {
      try {
        const text = (await readQuotePageText(request, library, store, signal)).slice(0, 12000);
        if (text.trim()) return { page: request.page, quote, sourcePdf: ref.sourceAssociationId ? undefined : ref.sourcePdf,
          sourceAssociationId: ref.sourceAssociationId, text };
      } catch { /* Optional evidence must not prevent the text turn. */ }
    })());
  }
  return (await Promise.all(jobs)).filter((page): page is TransientQuotePage => page !== undefined);
}

async function readQuotePageText(request: QuotePageRequest, library: PersonalLibrary, store: PdfDocumentStore, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const lease = store.acquire({ ...request, library });
  const wait = <T,>(promise: Promise<T>) => signal ? abortable(promise, signal) : promise;
  try {
    const pdf = await wait(lease.pdf);
    const page = await wait(pdf.getPage(request.page));
    const content = await wait(page.getTextContent());
    signal?.throwIfAborted();
    if (typeof request.source !== "string" && !(request.source instanceof Blob) && !library.canReadPdf(request.source)) return "";
    return content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("");
  } finally { lease.release(); }
}

export async function readAttachmentText(ref: PageAttachment, workId: string, library: PersonalLibrary, store: PdfDocumentStore, current?: CurrentQuoteSource, hosted?: HostedQuoteSources) {
  const request = resolveQuotePage(ref, workId, library, current, hosted);
  return request ? readQuotePageText(request, library, store) : "";
}
