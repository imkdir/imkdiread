import { AnnotationMode, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

export async function renderCoverPage(page: PDFPageProxy, number: number, signal: AbortSignal, longEdge = 800) {
  const canvas = document.createElement("canvas");
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: longEdge / Math.max(size.width, size.height) });
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  try {
    signal.throwIfAborted();
    const render = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
    const abort = () => render.cancel();
    signal.addEventListener("abort", abort, { once: true });
    try {
      await render.promise;
    } finally {
      signal.removeEventListener("abort", abort);
    }
    signal.throwIfAborted();
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!image) throw new Error("Couldn’t create a cover image.");
    return new File([image], `pdf-page-${number}.jpg`, { type: image.type });
  } finally {
    // Page resources belong to the shared document, not this raster job.
    canvas.width = canvas.height = 0;
  }
}
