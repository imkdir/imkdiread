import { AnnotationMode, getDocument, GlobalWorkerOptions, PDFDataRangeTransport, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export function openPersonalPdf(blob: Blob) {
  let cancelled = false;
  const range = new class extends PDFDataRangeTransport {
    requestDataRange(begin: number, end: number) {
      void blob.slice(begin, end).arrayBuffer().then((bytes) => {
        if (!cancelled) this.onDataRange(begin, new Uint8Array(bytes));
      }).catch(() => {
        if (!cancelled) void task.destroy().catch(() => {});
      });
    }

    abort() {
      cancelled = true;
    }
  }(blob.size, null, true);
  const resources = new URL(import.meta.env.BASE_URL + "pdf-resources/", window.location.origin).href;
  const task = getDocument({
    range,
    disableAutoFetch: true,
    disableStream: true,
    cMapUrl: resources + "cmaps/",
    standardFontDataUrl: resources + "standard_fonts/",
    iccUrl: resources + "iccs/",
    wasmUrl: resources + "wasm/",
    canvasMaxAreaInBytes: 16 * 1024 * 1024,
    stopAtErrors: true,
  });
  return task;
}

export async function renderCoverPage(page: PDFPageProxy, number: number, signal: AbortSignal, longEdge = 800, cleanup = true) {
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
    if (cleanup) page.cleanup();
    canvas.width = canvas.height = 0;
  }
}
