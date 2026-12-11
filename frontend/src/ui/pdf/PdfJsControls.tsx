import { CollectionSearch } from "../collection";
import { useRef, useState, type Ref } from "react";
import { AppIcon } from "../icon";
import type { FocusGuideBookmark, ReaderLayoutMode } from "./pdfViewerContract";
import { pageLayoutTargets } from "./readerPageLayout";
import { PdfPageIndexControl, PdfPageStepButton } from "./PdfPageNavigation";
import { MIN_SCALE, MAX_SCALE, SCALE_STEP } from "./pdfZoomLimits";
const TOOLBAR_ICON_SIZE = 16;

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
    <button type="button" className="pdfjs-viewer__btn pdfjs-viewer__btn--page-bookmark" aria-label={label} title={label} aria-pressed={bookmark.saved}
      disabled={!ready || pending || bookmark.saving || (bookmark.saved && !bookmark.onRemove)} onClick={() => void toggle()}>
      <AppIcon name={bookmark.saved ? "bookmark-filled-warm" : "bookmark"} size={TOOLBAR_ICON_SIZE} />
    </button>
    {failure?.page === bookmark.page && <span role="alert" className="pdfjs-viewer__bookmark-error">{failure.message}</span>}
  </>;
}

// Presentation only: the viewer owns navigation, zoom and find state.
export function PdfJsToolbar({ layout, toolbarRef, ready, scale, overviewOpen, onToggleOverview, onZoom, onFitWidth, preferencesOpen, onTogglePreferences }: {
  layout: ReaderLayoutMode; toolbarRef: Ref<HTMLDivElement>; ready: boolean; scale: number;
  overviewOpen: boolean; onToggleOverview: () => void; onZoom: (delta: number) => void; onFitWidth: () => void;
  preferencesOpen: boolean; onTogglePreferences?: () => void;
}) {
  return <div ref={toolbarRef} className="pdfjs-viewer__toolbar" data-pane-drag-header="" role="toolbar" aria-label="PDF controls">
    <div className="pdfjs-viewer__toolbar-leading">
      <button type="button" className="pdfjs-viewer__btn pdfjs-viewer__overview-toggle"
        aria-label={overviewOpen ? "Return to reading" : "Page overview"}
        title={overviewOpen ? "Return to reading" : "Page overview"}
        aria-pressed={overviewOpen} disabled={!ready} onClick={onToggleOverview}>
        <AppIcon name={overviewOpen ? "telescope-colored" : "telescope"} size={TOOLBAR_ICON_SIZE} />
      </button>

    </div>
    <div className="pdfjs-viewer__toolbar-group pdfjs-viewer__toolbar-center">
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
    </div>
    <div className="pdfjs-viewer__toolbar-trailing">
      {onTogglePreferences && <button type="button" className="pdfjs-viewer__btn" aria-label="Reader preferences" title="Reader preferences"
        aria-pressed={preferencesOpen} onClick={onTogglePreferences}><AppIcon name="settings" size={TOOLBAR_ICON_SIZE} /></button>}
    </div>
  </div>;
}

export function PdfJsFooter({ layout, pageOne, pageBookmark, ready, page, pageInput, numPages, findOpen, scrubberOpen, scrubberId, scrubberTriggerRef, bookmarkPages, onToggleScrubber, onGoToPage, onPageInputChange, onToggleFind, overviewOpen }: {
  layout: ReaderLayoutMode; pageOne?: number | null; pageBookmark?: FocusGuideBookmark;
  overviewOpen: boolean; ready: boolean; page: number; pageInput: string; numPages: number; findOpen: boolean;
  scrubberOpen: boolean; scrubberId: string; scrubberTriggerRef: Ref<HTMLButtonElement>; bookmarkPages: readonly number[]; onToggleScrubber: () => void;
  onGoToPage: (page: number) => void; onPageInputChange: (value: string) => void; onToggleFind: () => void;
}) {
  const targets = pageLayoutTargets(layout, page, numPages, pageOne);
  const previous = scrubberOpen ? bookmarkPages.filter(index => index < page).at(-1) : targets.previous;
  const next = scrubberOpen ? bookmarkPages.find(index => index > page) : targets.next;
  return <div className="pdfjs-viewer__toolbar pdfjs-viewer__footer-controls" role="toolbar" aria-label="PDF page navigation">
    <div className="pdfjs-viewer__toolbar-leading">
      {pageBookmark && <PageBookmarkButton bookmark={pageBookmark} ready={ready && !overviewOpen} />}
    </div>
    <div className="pdfjs-viewer__toolbar-group pdfjs-viewer__toolbar-center">
        <PdfPageStepButton className="pdfjs-viewer__btn" label={scrubberOpen ? "Previous bookmark" : "Previous page"}
          disabled={!ready || previous === undefined} onNavigate={() => { if (previous !== undefined) onGoToPage(previous); }}>
          <AppIcon name="chevron-backward" size={TOOLBAR_ICON_SIZE} />
        </PdfPageStepButton>
        <PdfPageIndexControl ready={ready} page={page} pageInput={pageInput} numPages={numPages}
          scrubberOpen={scrubberOpen} scrubberId={scrubberId} scrubberTriggerRef={scrubberTriggerRef}
          onToggleScrubber={onToggleScrubber} onGoToPage={onGoToPage} onPageInputChange={onPageInputChange} />
        <PdfPageStepButton className="pdfjs-viewer__btn" label={scrubberOpen ? "Next bookmark" : "Next page"}
          disabled={!ready || next === undefined} onNavigate={() => { if (next !== undefined) onGoToPage(next); }}>
          <AppIcon name="chevron-forward" size={TOOLBAR_ICON_SIZE} />
        </PdfPageStepButton>
    </div>
    <div className="pdfjs-viewer__toolbar-trailing">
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
  </div>;
}

export function PdfJsFindBar({ findInputRef, findQuery, findCount, onQueryChange, onFindAgain, onClose }: {
  findInputRef: Ref<HTMLInputElement>; findQuery: string; findCount: { current: number; total: number };
  onQueryChange: (query: string) => void; onFindAgain: (previous: boolean) => void; onClose: () => void;
}) {
  return (
    <div className="pdfjs-viewer__findbar" role="search" aria-label="Find in PDF">
      <CollectionSearch
        ref={findInputRef}
        className="pdfjs-viewer__find-input"
        aria-label="Find text"
        placeholder="Find in document…"
        value={findQuery}
        onValueChange={onQueryChange}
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
