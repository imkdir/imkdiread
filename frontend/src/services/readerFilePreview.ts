import type { PDFDocumentLoadingTask } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { LibraryItem, PersonalLibrary } from "./personalLibrary";
import { resolveApiUrl } from "../utils/APIClient";

export type ReaderPreviewSource = string | LibraryItem | File;

// Bound active document workers across all mounted file grids. Cancelled queued
// requests are removed immediately; a running job releases only after teardown.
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
  borrowedTask?: PDFDocumentLoadingTask) {
  const release = await acquire(parentSignal);
  const controller = new AbortController();
  const { signal } = controller;
  const cancelFromParent = () => controller.abort(parentSignal.reason);
  parentSignal.addEventListener("abort", cancelFromParent, { once: true });
  if (parentSignal.aborted) cancelFromParent();
  let deadline: number | undefined;
  const startDeadline = () => { deadline = window.setTimeout(() => controller.abort(new Error("PDF preview timed out.")), 30_000); };
  if (!borrowedTask) startDeadline();
  let task: PDFDocumentLoadingTask | undefined;
  let destruction: Promise<void> | undefined;
  const destroy = () => {
    if (task && !destruction) destruction = task.destroy().catch(() => {});
    return destruction;
  };
  const cancel = () => { void destroy(); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const { openPersonalPdf, renderCoverPage } = await import("./personalPdf");
    signal.throwIfAborted();
    if (borrowedTask) { /* The reader owns this task and its worker. */ }
    else if (typeof source === "string") {
      const { openPdfDocument } = await import("./pdfJsRuntime");
      signal.throwIfAborted();
      task = openPdfDocument(resolveApiUrl(source), undefined, true).task;
    } else if (source instanceof File) {
      task = openPersonalPdf(source);
    } else {
      if (!library) throw new Error("File access unavailable.");
      const blob = await library.open(source, signal);
      signal.throwIfAborted();
      task = openPersonalPdf(blob);
    }
    const documentTask = borrowedTask ?? task;
    if (!documentTask) throw new Error("PDF preview unavailable.");
    const pdf = await abortable(documentTask.promise, signal);
    if (borrowedTask) startDeadline();
    signal.throwIfAborted();
    onCount(pdf.numPages);
    for (let pageNumber = Math.max(1, firstPage); pageNumber <= Math.min(pdf.numPages, lastPage); pageNumber++) {
      signal.throwIfAborted();
      const page = await abortable(pdf.getPage(pageNumber), signal);
      signal.throwIfAborted();
      const image = await renderCoverPage(page, pageNumber, signal, longEdge, !borrowedTask);
      signal.throwIfAborted();
      onPage(pageNumber, image);
    }
  } finally {
    window.clearTimeout(deadline);
    parentSignal.removeEventListener("abort", cancelFromParent);
    signal.removeEventListener("abort", cancel);
    try { await destroy(); } finally { release(); }
  }
}
