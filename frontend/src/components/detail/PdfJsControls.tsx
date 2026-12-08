import { useLayoutEffect, useRef, useState, type Ref } from "react";
import { AppIcon } from "../AppIcon";
import type { ReaderLayoutMode } from "../../services/personalLibrary";
import { pageLayoutTargets } from "./readerPageLayout";
import type { FocusGuideBookmark } from "./FocusGuide";

export const MIN_SCALE = 0.4;
export const MAX_SCALE = 3.0;
export const SCALE_STEP = 0.15;

const TOOLBAR_ICON_SIZE = 16;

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
function PdfPageIndexControl({ ready, page, pageInput, numPages, scrubberOpen, scrubberId, scrubberTriggerRef, onToggleScrubber, onGoToPage, onPageInputChange }: {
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

function PageBookmarkButton({ bookmark, ready }: { bookmark: FocusGuideBookmark; ready: boolean }) {
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ page: number; message: string }>();
  const label = bookmark.saved ? `Remove bookmark on page ${bookmark.page}` : `Bookmark page ${bookmark.page}`;
  async function toggle() {
    if (active.current || bookmark.saving || (bookmark.saved && !bookmark.onRemove)) return;
    active.current = true;
    setPending(true);
    setFailure(undefined);
    try {
      const ok = await (bookmark.saved ? bookmark.onRemove!() : bookmark.onSave());
      if (!ok) throw new Error("Bookmark update failed");
    } catch {
      setFailure({ page: bookmark.page, message: bookmark.saved ? "Couldn’t remove bookmark" : "Couldn’t save page" });
    } finally {
      active.current = false;
      setPending(false);
    }
  }
  return <>
    <button type="button" className="pdfjs-viewer__btn" aria-label={label} title={label} aria-pressed={bookmark.saved}
      disabled={!ready || pending || bookmark.saving || (bookmark.saved && !bookmark.onRemove)} onClick={() => void toggle()}>
      <AppIcon name={bookmark.saved ? "bookmark-filled" : "bookmark"} size={TOOLBAR_ICON_SIZE} />
    </button>
    {failure?.page === bookmark.page && <span role="alert" className="pdfjs-viewer__bookmark-error">{failure.message}</span>}
  </>;
}

// Presentation only: the viewer owns navigation, zoom and find state.
export function PdfJsToolbar({ layout = "continuous", pageOne, pageBookmark, toolbarRef, ready, page, pageInput, numPages, scale, findOpen, scrubberOpen, scrubberId, scrubberTriggerRef, bookmarkPages, onToggleScrubber, onGoToPage, onPageInputChange, onZoom, onFitWidth, onToggleFind, overviewOpen, onToggleOverview }: {
  layout?: ReaderLayoutMode;
  pageOne?: number | null;
  pageBookmark?: FocusGuideBookmark;
  overviewOpen: boolean; onToggleOverview: () => void;
  toolbarRef: Ref<HTMLDivElement>; ready: boolean; page: number; pageInput: string; numPages: number; scale: number; findOpen: boolean;
  scrubberOpen: boolean; scrubberId: string; scrubberTriggerRef: Ref<HTMLButtonElement>; bookmarkPages: readonly number[]; onToggleScrubber: () => void;
  onGoToPage: (page: number) => void; onPageInputChange: (value: string) => void; onZoom: (delta: number) => void; onFitWidth: () => void; onToggleFind: () => void;
}) {
  const targets = pageLayoutTargets(layout, page, numPages, pageOne);
  const previous = scrubberOpen ? bookmarkPages.filter(index => index < page).at(-1) : targets.previous;
  const next = scrubberOpen ? bookmarkPages.find(index => index > page) : targets.next;
  return (
    <div ref={toolbarRef} className="pdfjs-viewer__toolbar" data-pane-drag-header="" role="toolbar" aria-label="PDF controls">
      <div className="pdfjs-viewer__toolbar-group">
        <button
          type="button"
          className="pdfjs-viewer__btn"
          aria-label={scrubberOpen ? "Previous bookmark" : "Previous page"}
          title={scrubberOpen ? "Previous bookmark" : "Previous page"}
          disabled={!ready || previous === undefined}
          onClick={() => { if (previous !== undefined) onGoToPage(previous); }}
        >
          <AppIcon name="chevron-backward" size={TOOLBAR_ICON_SIZE} />
        </button>
        <PdfPageIndexControl ready={ready} page={page} pageInput={pageInput} numPages={numPages}
          scrubberOpen={scrubberOpen} scrubberId={scrubberId} scrubberTriggerRef={scrubberTriggerRef}
          onToggleScrubber={onToggleScrubber} onGoToPage={onGoToPage} onPageInputChange={onPageInputChange} />
        <button
          type="button"
          className="pdfjs-viewer__btn"
          aria-label={scrubberOpen ? "Next bookmark" : "Next page"}
          title={scrubberOpen ? "Next bookmark" : "Next page"}
          disabled={!ready || next === undefined}
          onClick={() => { if (next !== undefined) onGoToPage(next); }}
        >
          <AppIcon name="chevron-forward" size={TOOLBAR_ICON_SIZE} />
        </button>
        {pageBookmark && <PageBookmarkButton bookmark={pageBookmark} ready={ready && !overviewOpen} />}
      </div>

      <button type="button" className="pdfjs-viewer__btn pdfjs-viewer__overview-toggle"
        aria-label={overviewOpen ? "Return to reading" : "Page overview"}
        title={overviewOpen ? "Return to reading" : "Page overview"}
        aria-pressed={overviewOpen} disabled={!ready} onClick={onToggleOverview}>
        <AppIcon name={overviewOpen ? "telescope-colored" : "telescope"} size={TOOLBAR_ICON_SIZE} />
      </button>

      <div className="pdfjs-viewer__toolbar-group">
        <button
          type="button"
          className="pdfjs-viewer__btn"
          aria-label="Zoom out"
          title="Zoom out"
          disabled={!ready || overviewOpen || scale <= MIN_SCALE}
          onClick={() => onZoom(-SCALE_STEP)}
        >
          <AppIcon name="minus" size={TOOLBAR_ICON_SIZE} />
        </button>
        <button
          type="button"
          className="pdfjs-viewer__btn pdfjs-viewer__zoom-label"
          aria-label={layout === "continuous" ? "Fit page width" : "Fit page"}
          title={layout === "continuous" ? "Fit width" : "Fit page"}
          disabled={!ready || overviewOpen}
          onClick={onFitWidth}
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          type="button"
          className="pdfjs-viewer__btn"
          aria-label="Zoom in"
          title="Zoom in"
          disabled={!ready || overviewOpen || scale >= MAX_SCALE}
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
      <span className="pdfjs-viewer__find-count" title={findQuery ? (findCount.total > 0 ? `${findCount.current} / ${findCount.total}` : "0 matches") : undefined}>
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
