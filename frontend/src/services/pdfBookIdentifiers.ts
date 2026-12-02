import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = worker;

export async function readPDFBookIdentifiers(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const task = getDocument({ url, disableAutoFetch: true, disableStream: true });
  const cancel = () => { void task.destroy().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const document = await task.promise;
    const { info } = await document.getMetadata();
    const fields = info as Record<string, unknown>;
    const title = typeof fields.Title === "string" ? fields.Title.trim().slice(0, 240) : "";
    const author = typeof fields.Author === "string" ? fields.Author.trim().slice(0, 120) : "";
    let isbn = "";
    for (let index = 1; index <= Math.min(4, document.numPages); index++) {
      signal.throwIfAborted();
      const page = await document.getPage(index);
      const { items } = await page.getTextContent();
      const lines = items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("");
      const match = lines.match(/\bISBN(?:[- ]?(?:13|10))?[\t :]*(?<isbn>(?:[0-9][\t \u00a0\u2010-\u2013-]*){12}[0-9]|(?:[0-9][\t \u00a0\u2010-\u2013-]*){9}[0-9X])(?![\t \u00a0\u2010-\u2013-]*[0-9])/i);
      if (match?.groups?.isbn) {
        isbn = match.groups.isbn.replace(/[^0-9X]/gi, "").toUpperCase();
        break;
      }
    }
    signal.throwIfAborted();
    return { title, author, isbn };
  } finally {
    signal.removeEventListener("abort", cancel);
    try { await task.destroy(); } catch { /* The worker may already be closed. */ }
    URL.revokeObjectURL(url);
  }
}
