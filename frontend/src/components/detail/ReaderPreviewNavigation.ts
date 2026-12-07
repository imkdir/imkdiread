import { createContext } from "react";
import type { ReaderPreviewCache } from "../../services/readerPreviewCache";
import type { PDFDocumentLoadingTask } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ReaderPreviewSource } from "../../services/readerFilePreview";
import { resolveApiUrl } from "../../utils/APIClient";

/** null means the reader is opening this exact source; undefined means independently owned. */
export type ReaderPreviewDocument = PDFDocumentLoadingTask | null | undefined;

export function samePreviewSource(a: ReaderPreviewSource | undefined, b: ReaderPreviewSource | undefined) {
  if (typeof a === "string" && typeof b === "string") {
    return resolveApiUrl(a).split("#", 1)[0] === resolveApiUrl(b).split("#", 1)[0];
  }
  // Library items are immutable snapshot witnesses. A replaced source must not borrow an old document.
  return a !== undefined && a === b;
}

/** Physical-page seek only; never a reading-progress mutation. */
export const ReaderPreviewNavigation = createContext<{
  viewerKey: string;
  associationId?: string;
  source?: ReaderPreviewSource;
  revision?: string;
  document: ReaderPreviewDocument;
  seek: (associationId: string, page: number) => void;
} | null>(null);

/** Retained preview artifacts outlive individual navigation destinations. */
export const ReaderPreviewRetention = createContext<ReaderPreviewCache | undefined>(undefined);
