import type { ReaderSideButtonMode } from "../../domain/pdf";
import "./ReaderSideButton.css";
import { PdfPageStepButton } from "./PdfPageNavigation";

export function ReaderSideButton({ mode, targets, onNavigate }: {
  mode: ReaderSideButtonMode;
  targets: { previous?: number; next?: number };
  onNavigate: (direction: 1 | -1) => void;
}) {
  const directions = mode === "upper-next" ? ["next", "previous"] as const : ["previous", "next"] as const;
  return <div className="reader-side-button" role="group" aria-label="Page navigation">
    {directions.map(direction => {
      const target = targets[direction];
      const label = direction === "next" ? "Next page" : "Previous page";
      return <PdfPageStepButton key={direction} label={label}
        disabled={target === undefined} onNavigate={() => { if (target !== undefined) onNavigate(direction === "next" ? 1 : -1); }} />;
    })}
  </div>;
}
