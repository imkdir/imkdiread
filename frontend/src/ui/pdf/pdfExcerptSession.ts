import type { PDFViewer as PDFViewerInstance } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import type { RefObject } from "react";
import { renderSavedQuoteUnderlines } from "../../components/detail/savedQuoteUnderlines";

/** Excerpts borrow the installed viewer and its already-rendered pages. */
export function createPdfExcerptSession(viewer: PDFViewerInstance, container: HTMLElement, overviewOpenRef: RefObject<boolean>) {
  let excerpt: { page: number; text: string; entered: boolean } | undefined;
  const clearExcerpt = () => {
    excerpt = undefined;
    container.querySelectorAll(".pdfjs-conversation-underlines").forEach(node => node.remove());
  };
  const visiblePages = () => {
    if (overviewOpenRef.current) return [];
    const bounds = container.getBoundingClientRect();
    return Array.from(container.querySelectorAll<HTMLElement>(".page[data-page-number]")).flatMap(element => {
      if (!element.getClientRects().length || getComputedStyle(element).visibility === "hidden") return [];
      const rect = element.getBoundingClientRect();
      return Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left) > 1 &&
        Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top) > 1 ? [Number(element.dataset.pageNumber)] : [];
    }).filter(n => Number.isSafeInteger(n) && n > 0);
  };
  const updateExcerpt = () => {
    if (!excerpt) return;
    const element = viewer.getPageView(excerpt.page - 1)?.div;
    const bounds = container.getBoundingClientRect();
    const rect = element?.getBoundingClientRect();
    const visible = !overviewOpenRef.current && Boolean(element?.isConnected && rect &&
      Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left) > 1 &&
      Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top) > 1);
    if (!visible) { if (excerpt.entered) clearExcerpt(); return; }
    excerpt.entered = true;
    if (element && !element.querySelector(":scope > .pdfjs-conversation-underlines")) renderSavedQuoteUnderlines(element, [{ id: -1, page: excerpt.page, text: excerpt.text }], true);
  };
  async function thumbnail(page: number) {
    const view = viewer.getPageView(page - 1);
    const pageElement: HTMLElement | undefined = view?.div;
    const original = pageElement?.querySelector<HTMLCanvasElement>(".canvasWrapper canvas");
    if (view?.renderingState !== 3 || !original?.width || !original.height) return;
    const canvas = document.createElement("canvas");
    const scale = 320 / Math.max(original.width, original.height);
    canvas.width = Math.max(1, Math.round(original.width * scale));
    canvas.height = Math.max(1, Math.round(original.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "white"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .85));
    canvas.width = canvas.height = 0;
    return blob ? new File([blob], `pdf-page-${page}.jpg`, { type: blob.type }) : undefined;
  }
  return {
    clearExcerpt, visiblePages, updateExcerpt, thumbnail,
    begin(page: number, text: string) { clearExcerpt(); excerpt = { page, text, entered: false }; },
    textLayerRendered(pageNumber: number, element: HTMLElement | undefined) {
      if (excerpt?.page === pageNumber) { element?.querySelector(":scope > .pdfjs-conversation-underlines")?.remove(); updateExcerpt(); }
    },
  };
}
