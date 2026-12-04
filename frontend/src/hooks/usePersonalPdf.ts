import { useEffect, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

type PdfDocument = { blob: Blob; pdf?: PDFDocumentProxy; failed?: boolean };

export function usePersonalPdf(blob: Blob | undefined) {
  const [document, setDocument] = useState<PdfDocument>();
  const current = document?.blob === blob ? document : undefined;
  const pdf = current?.pdf;

  useEffect(() => {
    if (!blob) return;
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    void import("../services/personalPdf").then(async ({ openPersonalPdf }) => {
      if (!active) return;
      task = openPersonalPdf(blob);
      const pdf = await task.promise;
      if (active) setDocument({ blob, pdf });
    }).catch(() => {
      if (active) setDocument({ blob, failed: true });
    });
    return () => {
      active = false;
      void task?.destroy().catch(() => {});
      setDocument((current) => current?.blob === blob ? undefined : current);
    };
  }, [blob]);

  return { pageCount: pdf?.numPages, failed: Boolean(current?.failed) };
}
