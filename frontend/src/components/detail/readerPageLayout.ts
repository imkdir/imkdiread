import type { ReaderLayoutMode } from "../../services/personalLibrary";

// PDF.js public scrollMode/spreadMode values. Keep page navigation based on
// physical PDF indices, independent of displayed publication page numbers.
export const pdfScrollMode = { vertical: 0, page: 3 } as const;
export const pdfSpreadMode = { none: 0, odd: 1 } as const;

export function pageLayoutTargets(layout: ReaderLayoutMode, page: number, total: number) {
  if (total < 1 || page < 1 || page > total) return { previous: undefined, next: undefined };
  const start = layout === "double" ? page - (page - 1) % 2 : page;
  const step = layout === "double" ? 2 : 1;
  return { previous: start > 1 ? Math.max(1, start - step) : undefined,
    next: start + step <= total ? start + step : undefined };
}

export const readerFitScale = (layout: ReaderLayoutMode) => layout === "continuous" ? "page-width" : "page-fit";
