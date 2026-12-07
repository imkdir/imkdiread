import type { Ref } from "react";
import { AppIcon } from "../AppIcon";

export const MIN_SCALE = 0.4;
export const MAX_SCALE = 3.0;
export const SCALE_STEP = 0.15;

const TOOLBAR_ICON_SIZE = 16;

// Presentation only: the viewer owns navigation, zoom and find state.
export function PdfJsToolbar({ toolbarRef, ready, page, pageInput, numPages, scale, findOpen, onGoToPage, onPageInputChange, onZoom, onFitWidth, onToggleFind }: {
  toolbarRef: Ref<HTMLDivElement>; ready: boolean; page: number; pageInput: string; numPages: number; scale: number; findOpen: boolean;
  onGoToPage: (page: number) => void; onPageInputChange: (value: string) => void; onZoom: (delta: number) => void; onFitWidth: () => void; onToggleFind: () => void;
}) {
  return (
    <div ref={toolbarRef} className="pdfjs-viewer__toolbar" role="toolbar" aria-label="PDF controls">
      <div className="pdfjs-viewer__toolbar-group">
        <button
          type="button"
          className="pdfjs-viewer__btn"
          aria-label="Previous page"
          title="Previous"
          disabled={!ready || page <= 1}
          onClick={() => onGoToPage(page - 1)}
        >
          <AppIcon name="chevron-backward" size={TOOLBAR_ICON_SIZE} />
        </button>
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
          <span className="pdfjs-viewer__page-total">/ {numPages || "–"}</span>
        </form>
        <button
          type="button"
          className="pdfjs-viewer__btn"
          aria-label="Next page"
          title="Next"
          disabled={!ready || page >= numPages}
          onClick={() => onGoToPage(page + 1)}
        >
          <AppIcon name="chevron-forward" size={TOOLBAR_ICON_SIZE} />
        </button>
      </div>

      <div className="pdfjs-viewer__toolbar-group">
        <button
          type="button"
          className="pdfjs-viewer__btn"
          aria-label="Zoom out"
          title="Zoom out"
          disabled={!ready || scale <= MIN_SCALE}
          onClick={() => onZoom(-SCALE_STEP)}
        >
          <AppIcon name="minus" size={TOOLBAR_ICON_SIZE} />
        </button>
        <button
          type="button"
          className="pdfjs-viewer__btn pdfjs-viewer__zoom-label"
          aria-label="Fit page width"
          title="Fit width"
          disabled={!ready}
          onClick={onFitWidth}
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          type="button"
          className="pdfjs-viewer__btn"
          aria-label="Zoom in"
          title="Zoom in"
          disabled={!ready || scale >= MAX_SCALE}
          onClick={() => onZoom(SCALE_STEP)}
        >
          <AppIcon name="plus" size={TOOLBAR_ICON_SIZE} fill="currentColor" />
        </button>
        <button
          type="button"
          className="pdfjs-viewer__btn"
          aria-label="Find in PDF"
          title="Find (⌘F)"
          aria-pressed={findOpen}
          disabled={!ready}
          onClick={onToggleFind}
        >
          <AppIcon name="search" size={TOOLBAR_ICON_SIZE} />
        </button>
      </div>
    </div>
  );
}

export function PdfJsFindBar({ findInputRef, findQuery, findCount, onQueryChange, onFindAgain, onClose }: {
  findInputRef: Ref<HTMLInputElement>; findQuery: string; findCount: { current: number; total: number };
  onQueryChange: (query: string) => void; onFindAgain: (previous: boolean) => void; onClose: () => void;
}) {
  return (
    <div className="pdfjs-viewer__findbar" role="search" aria-label="Find in PDF">
      <input
        ref={findInputRef}
        type="search"
        className="reader-panel-search pdfjs-viewer__find-input"
        aria-label="Find text"
        placeholder="Find in document…"
        value={findQuery}
        onChange={(event) => {
          const next = event.target.value;
          onQueryChange(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onFindAgain(event.shiftKey);
          }
        }}
      />
      <span className="pdfjs-viewer__find-count">
        {findQuery ? (findCount.total > 0 ? `${findCount.current} / ${findCount.total}` : "0 matches") : ""}
      </span>
      <button
        type="button"
        className="pdfjs-viewer__btn"
        aria-label="Previous match"
        disabled={!findQuery}
        onClick={() => onFindAgain(true)}
      >
        <AppIcon name="chevron-up" size={15} />
      </button>
      <button
        type="button"
        className="pdfjs-viewer__btn"
        aria-label="Next match"
        disabled={!findQuery}
        onClick={() => onFindAgain(false)}
      >
        <AppIcon name="chevron-up" size={15} style={{ transform: "rotate(180deg)" }} />
      </button>
      <button
        type="button"
        className="pdfjs-viewer__btn"
        aria-label="Close find"
        onClick={onClose}
      >
        <AppIcon name="close" size={15} />
      </button>
    </div>
  );
}
