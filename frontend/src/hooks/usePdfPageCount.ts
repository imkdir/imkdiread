import { useEffect, useState } from "react";
import { usePdfDocumentStore, usePersonalLibraryInstance } from "../components/PersonalLibraryContext";
import type { PdfSource } from "../services/pdfDocumentStore";

type PdfCount = { source: PdfSource; blob?: Blob; revision?: string; count?: number; failed?: boolean };

export function usePdfPageCount(source: PdfSource | undefined, revision?: string, blob?: Blob) {
  const store = usePdfDocumentStore();
  const library = usePersonalLibraryInstance();
  const [result, setResult] = useState<PdfCount>();
  const current = result?.source === source && result?.revision === revision && result?.blob === blob ? result : undefined;

  useEffect(() => {
    if (!source) return;
    let active = true;
    const request = { source, library, revision, blob };
    let lease: ReturnType<typeof store.acquire> | undefined;
    void (async () => {
      lease = store.acquire(request);
      const pdf = await lease.pdf;
      if (active) setResult({ source, revision, blob, count: pdf.numPages });
    })().catch(() => {
      if (active) setResult({ source, revision, blob, failed: true });
    }).finally(() => lease?.release());
    return () => { active = false; lease?.release(); };
  }, [source, revision, blob, store, library]);

  return { pageCount: current?.count, failed: Boolean(current?.failed) };
}
