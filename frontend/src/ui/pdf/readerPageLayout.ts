import type { ReaderLayoutMode } from "./pdfViewerContract";

// PDF.js public scrollMode/spreadMode values. Keep page navigation based on
// physical PDF indices, independent of displayed publication page numbers.
export const pdfScrollMode = { vertical: 0, page: 3 } as const;
export const pdfSpreadMode = { none: 0, odd: 1, even: 2 } as const;

/** PDF.js EVEN pairs 2–3, 4–5, etc.; page 1 stands alone on the right. */
export function spreadForLayout(layout: ReaderLayoutMode, pageOne?: number | null) {
  return layout !== "double" ? pdfSpreadMode.none : pageOne != null && pageOne % 2 === 1 ? pdfSpreadMode.even : pdfSpreadMode.odd;
}

export function pageLayoutTargets(layout: ReaderLayoutMode, page: number, total: number, pageOne?: number | null) {
  if (total < 1 || page < 1 || page > total) return { previous: undefined, next: undefined };
  const even = spreadForLayout(layout, pageOne) === pdfSpreadMode.even;
  const start = layout !== "double" ? page : even ? Math.max(1, page - page % 2) : page - (page - 1) % 2;
  const step = layout !== "double" || (even && start === 1) ? 1 : 2;
  return { previous: start > 1 ? Math.max(1, start - (layout === "double" ? 2 : 1)) : undefined,
    next: start + step <= total ? start + step : undefined };
}

export const readerFitScale = (layout: ReaderLayoutMode) => layout === "continuous" ? "page-width" : "page-fit";

/** Scroll in strip-sized steps, stopping once at a page edge before crossing
 * the inter-page gap. Coordinates are all in the same scroll viewport space. */
export function continuousReadingDelta(
  band: { top: number; bottom: number },
  current: { top: number; bottom: number },
  adjacent: { top: number; bottom: number } | undefined,
  direction: 1 | -1,
) {
  const step = band.bottom - band.top;
  if (step <= 0) return 0;
  const epsilon = 1;
  if (direction === 1) {
    const remaining = current.bottom - band.bottom;
    if (remaining > epsilon) return Math.min(step, remaining);
    return adjacent ? Math.max(0, adjacent.top - band.top) : 0;
  }
  const remaining = band.top - current.top;
  if (remaining > epsilon) return -Math.min(step, remaining);
  return adjacent ? Math.min(0, adjacent.bottom - band.bottom) : 0;
}

// Keep the historical key across all reader layouts and loading chrome.
export const READER_SIDEBAR_WIDTH_KEY = "plato.double-page-sidebar-width";
export const MIN_DOUBLE_PAGE_VIEWPORT_WIDTH = 240;
export const MIN_DOUBLE_PAGE_SIDEBAR_WIDTH = 280;
export const MAX_DOUBLE_PAGE_SIDEBAR_WIDTH = 760;
export const MIN_DOUBLE_PAGE_MAIN_WIDTH = 260;

export function clampDoublePageSidebarWidth(rootWidth: number, desiredWidth: number): number {
  if (!Number.isFinite(rootWidth) || !Number.isFinite(desiredWidth) || rootWidth <= 0) return 0;
  const maxAllowed = Math.max(0, Math.min(MAX_DOUBLE_PAGE_SIDEBAR_WIDTH, rootWidth - MIN_DOUBLE_PAGE_MAIN_WIDTH));
  const minAllowed = Math.min(MIN_DOUBLE_PAGE_SIDEBAR_WIDTH, maxAllowed);
  return Math.round(Math.min(maxAllowed, Math.max(minAllowed, desiredWidth)));
}

/** Reserve as much right-side clearance for an overlapping panel as safely
 * possible while keeping the double-page spread centered in the uncovered space. */
export function doublePagePanelClearance(stageWidth: number, coveredRight: number): number {
  if (!Number.isFinite(stageWidth) || !Number.isFinite(coveredRight) || stageWidth <= 0 || coveredRight <= 0) return 0;
  const maxClearance = Math.max(0, stageWidth - MIN_DOUBLE_PAGE_VIEWPORT_WIDTH);
  return Math.round(Math.min(coveredRight, maxClearance));
}

/** Fit every known page width, including mixed-size PDFs. PDF.js's built-in
 * page-width preset measures the current page alone. Reserve the viewer's
 * horizontal page border and fractional rounding room. */
export function continuousFitScale(available: number, widest: number, horizontalInset: number) {
  return available > horizontalInset && widest > 0 ? (available - horizontalInset) / widest : undefined;
}
