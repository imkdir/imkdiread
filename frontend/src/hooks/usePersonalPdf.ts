import { useEffect, useState } from "react";
import type { LibraryItem } from "../services/personalLibrary";
import { usePdfDocumentStore, usePersonalLibraryInstance } from "../components/PersonalLibraryContext";
import type { PdfLease } from "../services/pdfDocumentStore";

type PdfCount = { blob: Blob; item?: LibraryItem; count?: number; failed?: boolean };

export function usePersonalPdf(blob: Blob | undefined, item?: LibraryItem) {
  const store = usePdfDocumentStore();
  const library = usePersonalLibraryInstance();
  const [result, setResult] = useState<PdfCount>();
  const current = result?.blob === blob && result?.item === item ? result : undefined;

  useEffect(() => {
    if (!blob) return;
    let active = true;
    let lease: PdfLease | undefined;
    async function load() {
      if (!blob) return;
      lease = store.acquire({ source: item ?? blob, library, blob });
      const pdf = await lease.pdf;
      if (active) setResult({ blob, item, count: pdf.numPages });
    }
    void load().catch(() => {
      if (active) setResult({ blob, item, failed: true });
    }).finally(() => lease?.release());
    return () => { active = false; lease?.release(); };
  }, [blob, item, store, library]);

  return { pageCount: current?.count, failed: Boolean(current?.failed) };
}
