import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = worker;

interface PDFEvidence {
  filename: string;
  title: string;
  author: string;
  excerpt: string;
  images: string[];
}

export async function readPDFEvidence(blob: Blob, filename: string, signal: AbortSignal): Promise<PDFEvidence> {
  const evidence: PDFEvidence = { filename, title: "", author: "", excerpt: "", images: [] };
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const task = getDocument({ url, disableAutoFetch: true, disableStream: true });
  const cancel = () => { void task.destroy().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const document = await task.promise;
    const { info } = await document.getMetadata();
    const fields = info as Record<string, unknown>;
    if (typeof fields.Title === "string") evidence.title = fields.Title.slice(0, 320);
    if (typeof fields.Author === "string") evidence.author = fields.Author.slice(0, 320);
    const samples: number[] = [];
    for (let index = 1; index <= Math.min(4, document.numPages); index++) {
      signal.throwIfAborted();
      const page = await document.getPage(index);
      const { items } = await page.getTextContent();
      const sample = items.flatMap((item) => "str" in item ? [item.str + (item.hasEOL ? "\n" : " ")] : []).join("").trim();
      if (sample.length < 80 && samples.length < 2) samples.push(index);
      if (sample) evidence.excerpt += `\nPage ${index}\n${sample.slice(0, 3000)}\n`;
    }
    if (evidence.excerpt.trim().length < 650) {
      for (const index of samples) {
        signal.throwIfAborted();
        const page = await document.getPage(index);
        const size = page.getViewport({ scale: 1 });
        if (Math.max(size.width, size.height) <= 0) continue;
        const viewport = page.getViewport({ scale: 1000 / Math.max(size.width, size.height) });
        const canvas = window.document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        await page.render({ canvas, viewport }).promise;
        const data = canvas.toDataURL("image/jpeg", 0.68).split(",")[1];
        if (data && data.length <= 225_000) evidence.images.push(data);
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    signal.throwIfAborted();
    return evidence;
  } finally {
    signal.removeEventListener("abort", cancel);
    try { await task.destroy(); } catch { /* The worker may already be closed. */ }
    URL.revokeObjectURL(url);
  }
}
