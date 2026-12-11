import "./PdfSelectionOverlay.css";
import type { PdfHighlightAppearance } from "../../domain/pdf";
import { createPortal } from "react-dom";
import { AppIcon, type AppIconName } from "../icon";
import type { resolveQuoteExtension } from "./quoteSelectionRange";
import type { SavedQuoteAction } from "./pdfViewerContract";
import type { HighlightRect } from "./pdfSelectionGeometry";

export interface SelectionPopup {
  quote: string;
  pageNumber: number | null;
  x: number;
  y: number;
  placement: "above" | "below";
  savedId?: number;
  highlightId?: number;
  highlightAppearance?: PdfHighlightAppearance;
  highlightPalette?: boolean;
  extension?: ReturnType<typeof resolveQuoteExtension>;
}

export type Action = SavedQuoteAction | "back" | "save" | "highlight" | "lookup" | "underline" | `marker:${string}`;
export interface SelectionAction {
  action: Action;
  icon: AppIconName;
  label: string;
  color?: string;
  selected?: boolean;
}
export type Feedback = { action: Action; status: "pending" | "success" | "failure"; message?: string };

export function PdfSelectionHighlights({ highlightRects }: { highlightRects: HighlightRect[] }) {
  if (!highlightRects.length) return null;
  return (
    <div className="pdfjs-viewer__highlight-layer" aria-hidden="true">
      {highlightRects.map((rect, index) => (
        <div key={index} className={`pdfjs-viewer__highlight-rect${rect.marker ? " pdfjs-viewer__highlight-rect--marker" : ""}`}
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} />
      ))}
    </div>
  );
}

export function PdfSelectionActionOverlay({ selectionPopup, selectionHost, selectionActions, feedback, runSelectionAction, popupWidth }: {
  selectionPopup: SelectionPopup; selectionHost: HTMLElement; popupWidth?: number;
  selectionActions: SelectionAction[];
  feedback: Feedback | null; runSelectionAction: (action: Action) => Promise<void>;
}) {
  return createPortal(
    <div
      className={`pdfjs-viewer__selection-pill${selectionPopup.placement === "below" ? " pdfjs-viewer__selection-pill--below" : ""}${selectionPopup.highlightPalette ? " pdfjs-viewer__selection-pill--palette" : ""}`}
      role="group"
      aria-label={selectionPopup.highlightPalette ? "Highlight appearance" : "Quote actions"}
      style={{ left: selectionPopup.x, top: selectionPopup.y, width: popupWidth, boxSizing: "border-box" }}
      onPointerDown={(event) => event.preventDefault()}
    >
      {selectionActions.map(({ action, icon, label, color, selected }) => (
        <button key={action} type="button" className={`pdfjs-viewer__pill-btn${feedback?.action === action ? " pdfjs-viewer__pill-btn--feedback" : ""}`}
          data-action={action} aria-pressed={selected} style={color ? { color } : undefined} disabled={Boolean(feedback)} onClick={() => void runSelectionAction(action)}
          aria-label={feedback?.action === action ? `${label}: ${feedback.message ?? feedback.status}` : label} title={feedback?.action === action ? feedback.message ?? label : label}>
          {feedback?.action === action && feedback.status === "pending" ? <span className="plato-btn__activity" style={{ width: 16, height: 16 }} aria-hidden="true" />
            : feedback?.action === action ? <span className={`pdfjs-viewer__action-result pdfjs-viewer__action-result--${feedback.status}`}><AppIcon name={feedback.status === "success" ? "check" : "close"} size={13} /></span>
            : action.startsWith("marker:") ? (
              <span className="pdfjs-viewer__marker-swatch" aria-hidden="true">
                {selected && <span className="pdfjs-viewer__marker-remove"><AppIcon name="close" size={10} /></span>}
              </span>
            ) : <AppIcon name={icon} size={16} />}
        </button>
      ))}
      {feedback && <span role="status" className={feedback.message ? "pdfjs-viewer__action-error" : "pdfjs-viewer__action-status"}>{feedback.message ?? (feedback.status === "pending" ? "Working…" : "Done")}</span>}
    </div>, selectionHost
  );
}
