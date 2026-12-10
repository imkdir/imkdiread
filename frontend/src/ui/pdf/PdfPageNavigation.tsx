import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";

/** Shared native navigation affordance. The owner resolves the target and executes navigation. */
export function PdfPageStepButton({ className, label, title = label, disabled, onNavigate, children }: {
  className?: string; label: string; title?: string; disabled: boolean; onNavigate: () => void; children?: ReactNode;
}) {
  return <button type="button" className={className} aria-label={label} title={title} disabled={disabled} onClick={onNavigate}>{children}</button>;
}

const PAGE_SCRUB_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

export function PdfPageScrubber({ id, page, numPages, bookmarkPages, onGoToPage }: {
  id: string; page: number; numPages: number; bookmarkPages: readonly number[]; onGoToPage: (page: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const interaction = useRef<"pointer" | "keyboard" | null>(null);
  const range = useRef<HTMLInputElement>(null);
  const preview = Math.min(Math.max(1, draft ?? page), numPages);
  const position = (index: number) => `${100 * (index - 1) / Math.max(1, numPages - 1)}%`;

  function resetPreview() {
    interaction.current = null;
    setDragging(false);
    setDraft(null);
  }

  function commit(next: number) {
    resetPreview();
    if (Number.isSafeInteger(next) && next !== page) onGoToPage(next);
  }

  useLayoutEffect(() => {
    range.current?.focus({ preventScroll: true });
  }, []);

  return <div id={id} className="pdfjs-viewer__scrubber-strip" role="group" aria-label="Page scrubber">
    <div className="pdfjs-viewer__bookmark-track">
      <div className="pdfjs-viewer__bookmark-track-inner">
        {bookmarkPages.map(index => <button key={index} type="button" className="pdfjs-viewer__bookmark-marker"
          style={{ left: position(index) }} aria-label={`Go to bookmarked page ${index}`} title={`Page ${index}`}
          aria-current={index === page ? "page" : undefined}
          onClick={(event) => {
            // Overlapping touch targets still select the nearest visible dot.
            // Keyboard and assistive-technology activation retain exact identity.
            const track = event.currentTarget.parentElement?.getBoundingClientRect();
            if (event.detail === 0 || !track || track.width <= 0) { commit(index); return; }
            const target = 1 + (event.clientX - track.left) / track.width * (numPages - 1);
            const nearest = bookmarkPages.reduce((best, candidate) =>
              Math.abs(candidate - target) < Math.abs(best - target) ? candidate : best, index);
            commit(nearest);
          }} />)}
      </div>
    </div>
    <input ref={range} type="range" className="pdfjs-viewer__page-range" min={1} max={numPages} step={1} value={preview}
      aria-label="Page index" aria-valuetext={`Page ${preview} of ${numPages}`}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        interaction.current = "pointer";
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (interaction.current === "pointer" && event.isPrimary) setDragging(true);
      }}
      onPointerUp={(event) => {
        if (interaction.current === "pointer" && event.isPrimary) commit(event.currentTarget.valueAsNumber);
      }}
      onPointerCancel={resetPreview}
      onLostPointerCapture={() => {
        if (interaction.current === "pointer") resetPreview();
      }}
      onKeyDown={(event) => {
        if (interaction.current !== "pointer" && PAGE_SCRUB_KEYS.has(event.key)) interaction.current = "keyboard";
      }}
      onKeyUp={(event) => {
        if (interaction.current === "keyboard" && PAGE_SCRUB_KEYS.has(event.key)) commit(event.currentTarget.valueAsNumber);
      }}
      onBlur={resetPreview}
      onChange={(event) => {
        const next = event.currentTarget.valueAsNumber;
        if (interaction.current) setDraft(next);
        else commit(next);
      }}
    />
    {dragging && <div className="pdfjs-viewer__scrubber-tooltip-track" aria-hidden="true">
      <span className="pdfjs-viewer__scrubber-tooltip" style={{ left: position(preview) }}>{preview}</span>
    </div>}
  </div>;
}

// Two independent controls sharing a diagonal seam. Navigation remains viewer-owned.
export function PdfPageIndexControl({ ready, page, pageInput, numPages, scrubberOpen, scrubberId, scrubberTriggerRef, onToggleScrubber, onGoToPage, onPageInputChange }: {
  ready: boolean; page: number; pageInput: string; numPages: number;
  scrubberOpen: boolean; scrubberId: string; scrubberTriggerRef: Ref<HTMLButtonElement>;
  onToggleScrubber: () => void; onGoToPage: (page: number) => void; onPageInputChange: (value: string) => void;
}) {
  return <div className="pdfjs-viewer__page-pair" role="group" aria-label="Page index and count">
    <form className="pdfjs-viewer__page-form" onSubmit={(event) => {
      event.preventDefault();
      const parsed = Number.parseInt(pageInput.trim(), 10);
      if (Number.isInteger(parsed) && parsed > 0) onGoToPage(parsed);
      else onPageInputChange(String(page));
    }}>
      <input
        type="text"
        inputMode="numeric"
        aria-label="Current page"
        className="pdfjs-viewer__page-input"
        value={pageInput}
        disabled={!ready}
        onChange={(event) => onPageInputChange(event.target.value)}
        onBlur={() => {
          const parsed = Number.parseInt(pageInput.trim(), 10);
          if (Number.isInteger(parsed) && parsed > 0 && parsed !== page) onGoToPage(parsed);
          else onPageInputChange(String(page));
        }}
      />
    </form>
    {ready && numPages > 1
      ? <button ref={scrubberTriggerRef} type="button" className="pdfjs-viewer__page-total pdfjs-viewer__page-scrubber-trigger"
          aria-label={`Scrub page index, ${numPages} pages`} aria-expanded={scrubberOpen} aria-controls={scrubberOpen ? scrubberId : undefined}
          title="Scrub page index" onClick={onToggleScrubber}><span>{numPages}</span></button>
      : <span className="pdfjs-viewer__page-total" aria-label={numPages ? `${numPages} pages` : "Page count unavailable"}><span>{numPages || "–"}</span></span>}
  </div>;
}
