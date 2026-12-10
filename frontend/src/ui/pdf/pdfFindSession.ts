import type { EventBus, PDFViewer as PDFViewerInstance, PDFFindController } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import type { RefObject } from "react";

/** Find alignment is scoped to one viewer installation, never a document acquisition. */
export function installPdfFindSession({ eventBus, viewer, findController, container, pendingFocusFind,
  getBandRect, isCancelled, setFindCount }: {
  eventBus: EventBus; viewer: PDFViewerInstance; findController: PDFFindController;
  container: HTMLElement; pendingFocusFind: RefObject<boolean>;
  getBandRect?: () => DOMRect | undefined; isCancelled: () => boolean;
  setFindCount: (count: { current: number; total: number }) => void;
}) {
  let findFrame: number | undefined;
  eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: { current: number; total: number } }) => {
    if (!isCancelled()) setFindCount(matchesCount);
  });

  // PDF.js owns matching, selection, and the initial scroll. Reposition only
  // the selected match of an explicit find request, after its text layer
  // has received the highlight. Never continuously pin the reader to it.
  let selectedMatch: { pageIdx: number; matchIdx: number } | undefined;
  const alignSelectedMatch = () => {
    if (!pendingFocusFind.current || !selectedMatch || isCancelled()) return;
    if (findFrame !== undefined) window.cancelAnimationFrame(findFrame);
    findFrame = window.requestAnimationFrame(() => {
      findFrame = undefined;
      if (isCancelled() || !pendingFocusFind.current || !selectedMatch) return;
      const band = getBandRect?.();
      if (!band || band.height <= 0) { pendingFocusFind.current = false; return; }
      const current = findController.selected;
      if (!current || current.pageIdx !== selectedMatch.pageIdx || current.matchIdx !== selectedMatch.matchIdx) return;
      const pageElement: HTMLElement | undefined = viewer.getPageView(current.pageIdx)?.div;
      const highlights = pageElement?.querySelectorAll<HTMLElement>(".textLayer .highlight.selected");
      if (!highlights?.length) return; // Wait for the selected page's text layer.
      const rects = Array.from(highlights, element => element.getBoundingClientRect()).filter(rect => rect.height > 0);
      if (!rects.length) return;
      const top = Math.min(...rects.map(rect => rect.top));
      const bottom = Math.max(...rects.map(rect => rect.bottom));
      pendingFocusFind.current = false;
      if (top >= band.top && bottom <= band.bottom) return;
      const delta = (top + bottom - band.top - band.bottom) / 2;
      const target = Math.max(0, Math.min(container.scrollHeight - container.clientHeight, container.scrollTop + delta));
      container.scrollTop = target;
    });
  };
  eventBus.on("updatefindcontrolstate", ({ state, matchesCount }: { state: number; matchesCount?: { current: number; total: number } }) => {
    if (isCancelled()) return;
    if (matchesCount) setFindCount(matchesCount);
    // PDF.js FindState: FOUND=0, NOT_FOUND=1, WRAPPED=2, PENDING=3.
    if (state === 3) { selectedMatch = undefined; return; }
    if (state === 1) { pendingFocusFind.current = false; selectedMatch = undefined; return; }
    if (state !== 0 && state !== 2) return;
    const match = findController.selected;
    if (!match || match.pageIdx < 0 || match.matchIdx < 0) { selectedMatch = undefined; return; }
    selectedMatch = { pageIdx: match.pageIdx, matchIdx: match.matchIdx };
    alignSelectedMatch();
  });
  eventBus.on("updatetextlayermatches", ({ pageIndex }: { pageIndex: number }) => {
    if (pageIndex === -1 || pageIndex === selectedMatch?.pageIdx) alignSelectedMatch();
  });
  return {
    textLayerRendered(pageNumber: number) { if (pageNumber - 1 === selectedMatch?.pageIdx) alignSelectedMatch(); },
    dispose() { if (findFrame !== undefined) window.cancelAnimationFrame(findFrame); },
  };
}
