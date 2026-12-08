import { createContext } from "react";
import type { ReaderPreviewCache } from "../../services/readerPreviewCache";
import type { ReaderPreviewSource } from "../../services/readerFilePreview";
import { canonicalPdfUrl } from "../../services/pdfDocumentStore";

export function samePreviewSource(a: ReaderPreviewSource | undefined, b: ReaderPreviewSource | undefined) {
  if (typeof a === "string" && typeof b === "string") {
    return canonicalPdfUrl(a) === canonicalPdfUrl(b);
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
  blob?: Blob;
  pending?: boolean;
  seek: (associationId: string, page: number) => void;
} | null>(null);

/** Retained preview artifacts outlive individual navigation destinations. */
export const ReaderPreviewRetention = createContext<ReaderPreviewCache | undefined>(undefined);
