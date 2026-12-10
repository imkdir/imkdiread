import { AnnotationMode, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

/** Rasterize a borrowed page without acquiring or cleaning up its document.
 * The caller owns scheduling, sizing, encoding, retention and publication. */
export async function withPdfPageRaster<T>(page: PDFPageProxy,
  viewport: ReturnType<PDFPageProxy["getViewport"]>, signal: AbortSignal,
  encode: (canvas: HTMLCanvasElement) => T | Promise<T>): Promise<T> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  try {
    signal.throwIfAborted();
    const task = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
    const cancel = () => task.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try { await task.promise; } finally { signal.removeEventListener("abort", cancel); }
    signal.throwIfAborted();
    return await encode(canvas);
  } finally {
    // The shared document owns the page's resources; release only our canvas.
    canvas.width = canvas.height = 0;
  }
}
