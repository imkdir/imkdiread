import { pdfSpreadMode, spreadForLayout } from "./readerPageLayout";

/** Resolve the physical right page, never its displayed publication number. */
export function rightBookPageNumber(page: number, pageOne?: number | null) {
  const even = spreadForLayout("double", pageOne) === pdfSpreadMode.even;
  return even ? (page === 1 ? 1 : page - page % 2 + 1) : page - (page - 1) % 2 + 1;
}

export function rightBookPage(container: HTMLElement, page: number, pageOne?: number | null) {
  const right = rightBookPageNumber(page, pageOne);
  const node = container.querySelector<HTMLElement>(`.pdfViewer .page[data-page-number="${right}"]`);
  if (!node) return undefined;
  // The page is the layout authority. PDF.js may replace or resize its
  // raster canvas asynchronously without changing the physical paper.
  const rect = node.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 40) return undefined;
  return { page: right, rect, node };
}
