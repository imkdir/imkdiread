import type { ReaderSideButtonMode } from "../../services/personalLibrary";
import "./ReaderSideButton.css";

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
      return <button key={direction} type="button" aria-label={label} title={label}
        disabled={target === undefined} onClick={() => { if (target !== undefined) onNavigate(direction === "next" ? 1 : -1); }} />;
    })}
  </div>;
}
