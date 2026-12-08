import type { PdfDocumentStore, PdfLease } from "./pdfDocumentStore";
import type { LibraryItem, PersonalLibrary } from "./personalLibrary";

export type ReaderPreviewSource = string | LibraryItem | File;

// Bound active raster batches across file grids, independently of document ownership.
let running = 0;
const waiters: (() => void)[] = [];
function acquire(signal: AbortSignal): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const admit = () => {
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) { reject(signal.reason); return; }
      running++;
      resolve(() => {
        running--;
        waiters.shift()?.();
      });
    };
    const cancel = () => {
      const index = waiters.indexOf(admit);
      if (index >= 0) waiters.splice(index, 1);
      reject(signal.reason);
    };
    if (signal.aborted) { reject(signal.reason); return; }
    if (running < 2) admit();
    else {
      waiters.push(admit);
      signal.addEventListener("abort", cancel, { once: true });
    }
  });
}

// Cancelling a borrow must not destroy the reader's document or block a new seek.
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void promise.then(value => {
      signal.removeEventListener("abort", abort);
      resolve(value);
    }, error => {
      signal.removeEventListener("abort", abort);
      reject(error);
    });
  });
}

export async function renderReaderFilePreviewBatch(source: ReaderPreviewSource, library: PersonalLibrary | undefined, parentSignal: AbortSignal,
  firstPage: number, lastPage: number, longEdge: number,
  onCount: (count: number) => void, onPage: (page: number, image: File) => void,
  store: PdfDocumentStore, revision?: string, blob?: Blob, onText?: (page: number, text: string) => void) {
  const release = await acquire(parentSignal);
  const controller = new AbortController();
  const { signal } = controller;
  const cancelFromParent = () => controller.abort(parentSignal.reason);
  parentSignal.addEventListener("abort", cancelFromParent, { once: true });
  if (parentSignal.aborted) cancelFromParent();
  const deadline = window.setTimeout(() => controller.abort(new Error("PDF preview timed out.")), 30_000);
  let lease: PdfLease | undefined;
  try {
    const { renderCoverPage } = await import("./personalPdf");
    signal.throwIfAborted();
    lease = store.acquire({ source, library, revision, blob });
    const pdf = await abortable(lease.pdf, signal);
    signal.throwIfAborted();
    onCount(pdf.numPages);
    for (let pageNumber = Math.max(1, firstPage); pageNumber <= Math.min(pdf.numPages, lastPage); pageNumber++) {
      signal.throwIfAborted();
      const page = await abortable(pdf.getPage(pageNumber), signal);
      signal.throwIfAborted();
      const image = await renderCoverPage(page, pageNumber, signal, longEdge);
      signal.throwIfAborted();
      onPage(pageNumber, image);
      if (onText) {
        try {
          const content = await abortable(page.getTextContent(), signal);
          const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").slice(0, 12000);
          signal.throwIfAborted();
          onText(pageNumber, text);
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
    }
  } finally {
    window.clearTimeout(deadline);
    parentSignal.removeEventListener("abort", cancelFromParent);
    try { lease?.release(); } finally { release(); }
  }
}
