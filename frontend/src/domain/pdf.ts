export type PdfViewerEngine = "builtin" | "pdfjs";
export type ReaderLayoutMode = "continuous" | "single" | "double";
export interface PdfHighlightAppearance {
  style: "marker" | "underline";
  color: string | null;
}

export type ReaderSideButtonMode = "upper-next" | "lower-next";
