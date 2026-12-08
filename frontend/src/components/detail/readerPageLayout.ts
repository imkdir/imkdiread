import type { ReaderLayoutMode } from "../../services/personalLibrary";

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
