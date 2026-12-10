import { createPortal } from "react-dom";
import { AppIcon, type AppIconName } from "../../components/AppIcon";
import type { resolveQuoteExtension } from "../../components/detail/quoteSelectionRange";
import type { SavedQuoteAction } from "../../components/detail/pdfViewerContract";
import type { HighlightRect } from "./pdfSelectionGeometry";

export interface SelectionPopup {
  quote: string;
  pageNumber: number | null;
  x: number;
  y: number;
  placement: "above" | "below";
  isSingleWord: boolean;
  savedId?: number;
  extension?: ReturnType<typeof resolveQuoteExtension>;
}

export type Action = SavedQuoteAction | "save" | "lookup";
export type Feedback = { action: Action; status: "pending" | "success" | "failure"; message?: string };

export function PdfSelectionHighlights({ highlightRects }: { highlightRects: HighlightRect[] }) {
  if (!highlightRects.length) return null;
  return (
    <div className="pdfjs-viewer__highlight-layer" aria-hidden="true">
      {highlightRects.map((rect, index) => (
        <div key={index} className="pdfjs-viewer__highlight-rect"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} />
      ))}
    </div>
  );
}

export function PdfSelectionActionOverlay({ selectionPopup, selectionHost, selectionActions, feedback, runSelectionAction }: {
  selectionPopup: SelectionPopup; selectionHost: HTMLElement;
  selectionActions: { action: Action; icon: AppIconName; label: string }[];
  feedback: Feedback | null; runSelectionAction: (action: Action) => Promise<void>;
}) {
  return createPortal(
    <div
      className={
        selectionPopup.placement === "below"
          ? "pdfjs-viewer__selection-pill pdfjs-viewer__selection-pill--below"
          : "pdfjs-viewer__selection-pill"
      }
      role="group"
      aria-label="Quote actions"
      style={{ left: selectionPopup.x, top: selectionPopup.y }}
      onPointerDown={(event) => event.preventDefault()}
    >
      {selectionActions.map(({ action, icon, label }) => (
        <button key={action} type="button" className={`pdfjs-viewer__pill-btn${feedback?.action === action ? " pdfjs-viewer__pill-btn--feedback" : ""}`}
          data-action={action} disabled={Boolean(feedback)} onClick={() => void runSelectionAction(action)}
          aria-label={feedback?.action === action ? `${label}: ${feedback.message ?? feedback.status}` : label} title={feedback?.action === action ? feedback.message ?? label : label}>
          {feedback?.action === action && feedback.status === "pending" ? <span className="plato-btn__activity" style={{ width: 16, height: 16 }} aria-hidden="true" />
            : feedback?.action === action ? <span className={`pdfjs-viewer__action-result pdfjs-viewer__action-result--${feedback.status}`}><AppIcon name={feedback.status === "success" ? "check" : "close"} size={13} /></span>
            : <AppIcon name={icon} size={16} />}
        </button>
      ))}
      {feedback && <span role="status" className={feedback.message ? "pdfjs-viewer__action-error" : "pdfjs-viewer__action-status"}>{feedback.message ?? (feedback.status === "pending" ? "Working…" : "Done")}</span>}
    </div>, selectionHost
  );
}
