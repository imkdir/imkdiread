import type { PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { withPdfPageRaster } from "./pdfPageRaster";

export async function renderCoverPage(page: PDFPageProxy, number: number, signal: AbortSignal, longEdge = 800) {
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: longEdge / Math.max(size.width, size.height) });
  return withPdfPageRaster(page, viewport, signal, async canvas => {
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!image) throw new Error("Couldn’t create a cover image.");
    return new File([image], `pdf-page-${number}.jpg`, { type: image.type });
  });
}
