import { useCallback, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { PanelSurface, SlidePanel } from "../panel";

const defaultResultsShare = 0.34;
const minimumResultsHeight = 125;
const minimumDetailHeight = 150;

type Drag = { pointerId: number; startY: number; startHeight: number };

export function DictionaryPanel({ open, onToggle, onClose, onClosed, results, detail }: {
  open: boolean;
  onToggle: () => void;
  onClose?: () => void;
  onClosed: () => void;
  results: ReactNode;
  detail: ReactNode;
}) {
  const detailId = useId();
  const [resultsShare, setResultsShare] = useState(defaultResultsShare);
  const [available, setAvailable] = useState(0);
  const drag = useRef<Drag | null>(null);

  const observeDivider = useCallback((divider: HTMLDivElement | null) => {
    const surface = divider?.parentElement;
    if (!divider || !surface) return;
    const resize = new ResizeObserver(([entry]) => {
      const height = Math.max(0, entry.contentRect.height - divider.offsetHeight);
      if (height) setAvailable(height);
    });
    resize.observe(surface);
    return () => {
      resize.disconnect();
      drag.current = null;
    };
  }, []);

  // Keep both sides usable even in a short reader window.
  const min = Math.min(minimumResultsHeight, available * 0.42);
  const max = available - Math.min(minimumDetailHeight, available * 0.42);
  const resultsHeight = Math.min(max, Math.max(min, available * resultsShare));
  const detailPercent = (results: number) => available ? Math.round(100 * (available - results) / available) : 0;

  const style = available
    ? { "--dictionary-results-height": `${resultsHeight}px` } as CSSProperties
    : undefined;

  function resizeTo(height: number) {
    if (available) setResultsShare(Math.min(max, Math.max(min, height)) / available);
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || !available || drag.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: resultsHeight };
    event.currentTarget.setAttribute("data-dragging", "");
  }

  function moveDivider(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.pointerId === event.pointerId) resizeTo(active.startHeight + event.clientY - active.startY);
  }

  function stopDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.removeAttribute("data-dragging");
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 48 : 16;
    switch (event.key) {
      case "ArrowUp": resizeTo(resultsHeight - step); break;
      case "ArrowDown": resizeTo(resultsHeight + step); break;
      case "Home": resizeTo(max); break;
      case "End": resizeTo(min); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <SlidePanel kind="dictionary" size="compact" sidebarSlot
      mode={open ? "open" : "closed"} onToggle={onToggle} onClose={onClose} onClosed={onClosed}>
      <PanelSurface as="div" className="imported-dictionary" style={style} data-split={Boolean(detail) || undefined}>
        {results}
        {detail && (
          <>
            <div
              ref={observeDivider}
              className="imported-dictionary__divider"
              role="separator"
              aria-orientation="horizontal"
              aria-label="Dictionary detail height"
              aria-controls={detailId}
              aria-valuemin={detailPercent(max)}
              aria-valuemax={detailPercent(min)}
              aria-valuenow={detailPercent(resultsHeight)}
              tabIndex={0}
              onPointerDown={startDrag}
              onPointerMove={moveDivider}
              onPointerUp={stopDrag}
              onPointerCancel={stopDrag}
              onLostPointerCapture={stopDrag}
              onDoubleClick={() => setResultsShare(defaultResultsShare)}
              onKeyDown={resizeWithKeyboard}
            />
            <div id={detailId} className="imported-dictionary__detail-slot">{detail}</div>
          </>
        )}
      </PanelSurface>
    </SlidePanel>
  );
}
