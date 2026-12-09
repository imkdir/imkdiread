import { requireAccountScope, type AccountScope } from "../application/accountScope";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { LibraryItem, PersonalLibrary } from "./personalLibrary";
import { resolveApiUrl } from "../utils/APIClient";

export type PdfSource = string | LibraryItem | Blob;
export type PdfRequest = { source: PdfSource; library?: PersonalLibrary; revision?: string; blob?: Blob };
export type PdfLease = { pdf: Promise<PDFDocumentProxy>; release: () => void };

type Entry = {
  source: PdfSource;
  library?: PersonalLibrary;
  revision?: string;
  controller: AbortController;
  task?: PDFDocumentLoadingTask;
  pdf: Promise<PDFDocumentProxy>;
  refs: number;
  ready: boolean;
  retired: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

export function canonicalPdfUrl(url: string): string {
  const resolved = new URL(resolveApiUrl(url), window.location.href);
  resolved.hash = "";
  return resolved.href;
}

function isLibraryItem(source: PdfSource): source is LibraryItem {
  return typeof source !== "string" && !(source instanceof Blob);
}

/** Account-local document ownership. Only the store can destroy its loading tasks.
 * Private sources use immutable, access-checked library snapshot witnesses, not
 * filenames or object URLs. Hosted sources retain their query and revision. */
export class PdfDocumentStore {
  private readonly scope: AccountScope;
  constructor(scope: AccountScope) { this.scope = scope; }

  private entries = new Set<Entry>();
  private idle: Entry[] = [];
  private static readonly idleLimit = 2;
  private static readonly idleMs = 15_000;

  acquire(request: PdfRequest): PdfLease {
    requireAccountScope(this.scope);
    const source = typeof request.source === "string" ? canonicalPdfUrl(request.source) : request.source;
    const library = isLibraryItem(source) ? request.library : undefined;
    const revision = typeof source === "string" ? request.revision : undefined;
    if (isLibraryItem(source) && !library?.canReadPdf(source)) throw new Error("File access unavailable.");
    // A matching active lease may still describe an older observed revision.
    // Do not create a duplicate worker for it or retire the newer active entry.
    let entry = [...this.entries].find(candidate => (!candidate.retired || candidate.refs > 0) && candidate.source === source && candidate.library === library && candidate.revision === revision);
    if (!entry) {
      // A newly observed revision must not reuse another version's idle worker.
      // Existing consumers keep their leases until they finish.
      for (const previous of this.entries) {
        if (previous.source === source && previous.library === library && revision !== undefined && previous.revision !== revision) {
          this.retire(previous);
        }
      }
      const controller = new AbortController();
      const fresh: Entry = { source, library, revision, controller, pdf: undefined as unknown as Promise<PDFDocumentProxy>, refs: 0, ready: false, retired: false };
      fresh.pdf = this.open(fresh, request.blob).then(pdf => {
        requireAccountScope(this.scope);
        controller.signal.throwIfAborted();
        fresh.ready = true;
        return pdf;
      }).catch(error => {
        this.destroy(fresh);
        throw error;
      });
      // A released or cancelled consumer may not await its lease.
      void fresh.pdf.catch(() => {});
      this.entries.add(fresh);
      entry = fresh;
    }
    const leased = entry;
    this.removeIdle(leased);
    leased.refs++;
    let released = false;
    return { pdf: leased.pdf, release: () => {
      if (released) return;
      released = true;
      leased.refs--;
      if (leased.refs !== 0 || !this.entries.has(leased)) return;
      if (!leased.ready || leased.retired || (typeof leased.source === "string" && leased.revision === undefined) || (isLibraryItem(leased.source) && !leased.library?.canReadPdf(leased.source))) {
        this.destroy(leased);
        return;
      }
      this.idle.push(leased);
      leased.timer = setTimeout(() => this.destroy(leased), PdfDocumentStore.idleMs);
      while (this.idle.length > PdfDocumentStore.idleLimit) this.destroy(this.idle[0]);
    } };
  }

  private async open(entry: Entry, supplied?: Blob) {
    const { signal } = entry.controller;
    const { openPdfDocument } = await import("./pdfJsRuntime");
    requireAccountScope(this.scope);
    signal.throwIfAborted();
    const blob = isLibraryItem(entry.source) ? supplied ?? await entry.library!.open(entry.source, signal) : entry.source instanceof Blob ? entry.source : undefined;
    requireAccountScope(this.scope);
    signal.throwIfAborted();
    if (isLibraryItem(entry.source) && !entry.library?.canReadPdf(entry.source)) throw new Error("File access unavailable.");
    entry.task = openPdfDocument(typeof entry.source === "string" ? entry.source : "", blob, true).task;
    return entry.task.promise;
  }

  private removeIdle(entry: Entry) {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    const index = this.idle.indexOf(entry);
    if (index >= 0) this.idle.splice(index, 1);
  }

  private retire(entry: Entry) {
    entry.retired = true;
    if (!entry.refs) this.destroy(entry);
  }

  private destroy(entry: Entry) {
    this.entries.delete(entry);
    this.removeIdle(entry);
    entry.controller.abort();
    const task = entry.task;
    entry.task = undefined;
    if (task) void task.destroy().catch(() => {});
  }

  /** Drop private entries when access or their immutable source witness is lost. */
  reconcileLibrary() {
    for (const entry of this.entries) {
      if (isLibraryItem(entry.source) && !entry.library?.canReadPdf(entry.source)) this.destroy(entry);
    }
  }

  clear() {
    for (const entry of this.entries) this.destroy(entry);
  }
}
