import { useEffect, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

type PdfDocument = { blob: Blob; pdf?: PDFDocumentProxy; failed?: boolean };
type PdfPage = { number: number; image: File };

export function usePersonalPdf(blob: Blob | undefined, showCandidates: boolean) {
  const [document, setDocument] = useState<PdfDocument>();
  const [previews, setPreviews] = useState<{ pdf: PDFDocumentProxy; pages: PdfPage[]; failed: boolean }>();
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

  useEffect(() => {
    if (!pdf || !showCandidates) return;
    const controller = new AbortController();
    const { signal } = controller;
    void import("../services/personalPdf").then(async ({ renderCoverPage }) => {
      const pages: PdfPage[] = [];
      let failed = false;
      for (let number = 1; number <= Math.min(4, pdf.numPages); number++) {
        if (signal.aborted) return;
        try {
          const page = await pdf.getPage(number);
          pages.push({ number, image: await renderCoverPage(page, number, signal) });
        } catch {
          failed = true;
        }
      }
      if (!signal.aborted) setPreviews({ pdf, pages, failed });
    });
    return () => {
      controller.abort();
      setPreviews((current) => current?.pdf === pdf ? undefined : current);
    };
  }, [pdf, showCandidates]);

  const candidates = previews?.pdf === pdf ? previews : undefined;
  return {
    pageCount: pdf?.numPages,
    pages: candidates?.pages,
    loading: Boolean(blob && !current?.failed && !candidates && showCandidates),
    failed: Boolean(current?.failed || candidates?.failed),
  };
}
