import {
  getDocument,
  GlobalWorkerOptions,
  PDFDataRangeTransport,
  type PDFDocumentLoadingTask,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFPageView, PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import { normalizeQuoteText } from "../utils/quoteText";

GlobalWorkerOptions.workerSrc = workerUrl;

let viewerModulePromise: Promise<typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs")> | null = null;

export function loadPdfViewerModule() {
  if (!viewerModulePromise) {
    viewerModulePromise = import("pdfjs-dist/legacy/web/pdf_viewer.mjs").catch(error => {
      viewerModulePromise = null;
      throw error;
    });
  }
  return viewerModulePromise;
}

export function parsePdfViewerUrl(url: string): { cleanUrl: string; initialPage: number } {
  const [cleanUrl, hash = ""] = url.split("#", 2);
  const match = /(?:^|&)page=(\d+)/.exec(hash);
  const parsed = match ? Number.parseInt(match[1], 10) : 1;
  return {
    cleanUrl,
    initialPage: Number.isInteger(parsed) && parsed > 0 ? parsed : 1,
  };
}

export function openPdfDocument(
  url: string,
  blob?: Blob,
  rangeOnly = false,
): { task: PDFDocumentLoadingTask; initialPage: number } {
  const { cleanUrl, initialPage } = parsePdfViewerUrl(url);
  const resources = new URL(import.meta.env.BASE_URL + "pdf-resources/", window.location.origin).href;
  const commonOptions = {
    cMapUrl: resources + "cmaps/",
    standardFontDataUrl: resources + "standard_fonts/",
    iccUrl: resources + "iccs/",
    wasmUrl: resources + "wasm/",
    canvasMaxAreaInBytes: 16 * 1024 * 1024,
  };

  if (blob) {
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

    const task = getDocument({
      range,
      disableAutoFetch: true,
      disableStream: true,
      ...commonOptions,
    });
    return { task, initialPage };
  }

  const task = getDocument({
    url: cleanUrl,
    ...(rangeOnly ? { disableAutoFetch: true, disableStream: true } : {}),
    ...commonOptions,
  });
  return { task, initialPage };
}

interface TextItemLike {
  str: string;
  transform: number[];
  height: number;
  width: number;
  hasEOL: boolean;
}

function isTextItem(item: unknown): item is TextItemLike {
  return Boolean(item && typeof item === "object" && "str" in item && "transform" in item);
}

export async function extractTextInViewportBand(
  viewer: PDFViewer,
  bandTop: number,
  bandBottom: number,
): Promise<{ quote: string; pageNumber: number } | null> {
  if (bandBottom <= bandTop) return null;

  const chunks: string[] = [];
  let firstPageNumber: number | null = null;

  for (let index = 0; index < viewer.pagesCount; index++) {
    const pageView = viewer.getPageView(index) as PDFPageView | undefined;
    if (!pageView?.div || !pageView.pdfPage || !pageView.viewport) continue;

    const surface = pageView.div.querySelector(".canvasWrapper") ?? pageView.div;
    const rect = surface.getBoundingClientRect();
    if (rect.height <= 0) continue;

    const overlapTop = Math.max(bandTop, rect.top);
    const overlapBottom = Math.min(bandBottom, rect.bottom);
    if (overlapBottom <= overlapTop) continue;

    const vpTop = ((overlapTop - rect.top) / rect.height) * pageView.viewport.height;
    const vpBottom = ((overlapBottom - rect.top) / rect.height) * pageView.viewport.height;
    const [, pdfY1] = pageView.viewport.convertToPdfPoint(0, vpTop);
    const [, pdfY2] = pageView.viewport.convertToPdfPoint(0, vpBottom);
    const yMin = Math.min(pdfY1, pdfY2);
    const yMax = Math.max(pdfY1, pdfY2);

    const content = await pageView.pdfPage.getTextContent();
    const lines: string[] = [];
    let currentLine = "";
    let lastBaselineY: number | null = null;
    let lastLineHeight = 12;

    for (const rawItem of content.items) {
      if (!isTextItem(rawItem)) continue;
      const itemHeight = Math.abs(rawItem.height || rawItem.transform[3] || 10);
      const baselineY = rawItem.transform[5];
      const visualMidY = baselineY + itemHeight * 0.4;
      if (visualMidY < yMin || visualMidY > yMax) continue;

      if (lastBaselineY !== null) {
        const verticalDelta = Math.abs(lastBaselineY - baselineY);
        if (verticalDelta > lastLineHeight * 1.5) {
          if (currentLine.trim()) {
            lines.push(currentLine.trimEnd());
            lines.push("");
          }
          currentLine = "";
        } else if (verticalDelta > itemHeight * 0.45 && currentLine.trim()) {
          lines.push(currentLine.trimEnd());
          currentLine = "";
        }
      }

      currentLine += rawItem.str;
      if (rawItem.hasEOL) {
        if (currentLine.trim()) lines.push(currentLine.trimEnd());
        currentLine = "";
      }

      lastBaselineY = baselineY;
      lastLineHeight = Math.max(itemHeight, 8);
    }

    if (currentLine.trim()) lines.push(currentLine.trimEnd());

    const pageText = normalizeQuoteText(lines.join("\n"));
    if (pageText) {
      if (firstPageNumber === null) firstPageNumber = pageView.id;
      chunks.push(pageText);
    }
  }

  const quote = chunks.join("\n\n").trim();
  if (!quote || firstPageNumber === null) return null;
  return { quote, pageNumber: firstPageNumber };
}
