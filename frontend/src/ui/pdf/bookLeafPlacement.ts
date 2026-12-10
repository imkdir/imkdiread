import { pdfSpreadMode, spreadForLayout } from "./readerPageLayout";

/** Resolve the physical right page, never its displayed publication number. */
export function rightBookPage(container: HTMLElement, page: number, pageOne?: number | null) {
  const even = spreadForLayout("double", pageOne) === pdfSpreadMode.even;
  const right = even ? (page === 1 ? 1 : page - page % 2 + 1) : page - (page - 1) % 2 + 1;
  const node = container.querySelector<HTMLElement>(`.pdfViewer .page[data-page-number="${right}"]`);
  if (!node) return undefined;
  const surface = node.querySelector<HTMLElement>(".canvasWrapper") ?? node;
  const rect = surface.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 40) return undefined;
  return { page: right, rect, node };
}
