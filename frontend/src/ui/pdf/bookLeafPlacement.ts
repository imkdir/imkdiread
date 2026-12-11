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
  const rect = pdfPageSurface(node);
  if (rect.width < 40 || rect.height < 40) return undefined;
  return { page: right, rect, node };
}


/** The PDF raster excludes the page gutter. Its wrapper and the cold page
 * content box describe the same surface before and after rasterization. */
export function pdfPageSurface(node: HTMLElement) {
  const surface = node.querySelector<HTMLElement>(".canvasWrapper");
  const rect = surface?.getBoundingClientRect();
  if (rect?.width && rect.height) return rect;
  const bounds = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const borders = [style.borderLeftWidth, style.borderRightWidth, style.borderTopWidth, style.borderBottomWidth].map(Number.parseFloat);
  const [left, right, top, bottom] = borders;
  if (!left && !right && !top && !bottom) return bounds;
  const sx = bounds.width / node.offsetWidth, sy = bounds.height / node.offsetHeight;
  return new DOMRect(bounds.left + left * sx, bounds.top + top * sy, bounds.width - (left + right) * sx, bounds.height - (top + bottom) * sy);
}
