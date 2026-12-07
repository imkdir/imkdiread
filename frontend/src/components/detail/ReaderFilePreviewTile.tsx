import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PanelSelectionMark, SkeletonBlock } from "../../ui/panel";
import { renderReaderFilePreviewBatch, type ReaderPreviewSource } from "../../services/readerFilePreview";
import { usePersonalImage } from "../../hooks/usePersonalImage";
import type { PersonalLibrary } from "../../services/personalLibrary";
import { AppIcon } from "../AppIcon";
import { PdfArtwork } from "../PdfCover";
import { ReaderPreviewNavigation, ReaderPreviewRetention, samePreviewSource, type ReaderPreviewDocument } from "./ReaderPreviewNavigation";
import type { ReaderPreviewCache } from "../../services/readerPreviewCache";
import type { ReaderFileOption } from "./readerFileSections";
import "./ReaderFilePreviewTile.css";

type PreviewJob = { first: number; last: number; controller: AbortController };
type PreviewPublication = { cache?: ReaderPreviewCache; revision?: string; source: ReaderPreviewSource; library?: PersonalLibrary; coverMode: boolean; sharedDocument?: ReaderPreviewDocument;
  count?: number; pages: ReadonlyMap<number, File>; failed?: number };
type PreviewSession = Omit<PreviewPublication, "pages"> & { pages: Map<number, File>; job?: PreviewJob; window?: { start: number; limit: number } };

export function ReaderFilePreviewTile({ file, library, sharedDocument: explicitDocument, previewRevision, active, selected, loadPreview = true, startPage = 1, pageLimit, followPage, selectedPage, onSelect, onSelectPage, onClearCover, onPageCount, disabled = false, showName = true, showDetail = showName, deferFallback = false, pendingPage, onSeekPage, onSeekError }: {
  file: ReaderFileOption; library?: PersonalLibrary; sharedDocument?: ReaderPreviewDocument; previewRevision?: string; active: boolean; selected: boolean; loadPreview?: boolean; startPage?: number; pageLimit?: number;
  followPage?: number; selectedPage?: number; onSelect?: () => void; onSelectPage?: (page: number, image: File) => void; onClearCover?: () => void; onPageCount?: (count: number) => void;
  disabled?: boolean; showName?: boolean; showDetail?: boolean; deferFallback?: boolean;
  pendingPage?: number; onSeekPage?: (page: number) => void; onSeekError?: (page: number) => void;
}) {
  const source = file.unavailable ? undefined : file.preview;
  const cache = useContext(ReaderPreviewRetention);
  const navigation = useContext(ReaderPreviewNavigation);
  // All preview consumers can borrow the exact reader source, including the
  // Work/File Info cover selectors. null continues to mean "opening".
  const matchingReader = navigation && samePreviewSource(source, navigation.source) &&
    (previewRevision === undefined || navigation.revision === undefined || previewRevision === navigation.revision);
  const sharedDocument = explicitDocument !== undefined ? explicitDocument : matchingReader ? navigation?.document : undefined;
  const start = Math.max(1, Math.trunc(startPage) || 1);
  const limit = pageLimit === undefined ? Infinity : start + pageLimit - 1;
  const initial = selectedPage !== undefined && selectedPage >= start && selectedPage <= limit ? selectedPage : Math.min(limit, Math.max(start, followPage ?? start));
  const coverMode = Boolean(onSelectPage);
  const longEdge = coverMode ? 800 : 320;
  const primaryCover = usePersonalImage(!coverMode ? file.coverUrl : undefined);
  const fallbackCover = usePersonalImage(!coverMode && file.fallbackCoverUrl !== file.coverUrl ? file.fallbackCoverUrl : undefined);
  const [failedCovers, setFailedCovers] = useState<string[]>([]);
  const coverUrl = [primaryCover, fallbackCover].find(url => url && !failedCovers.includes(url));
  const [browsingPdf, setBrowsingPdf] = useState(false);
  const hasCover = Boolean(coverUrl);
  const showingCover = hasCover && !browsingPdf;
  const surface = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [cursor, setCursor] = useState({ source, library, start, followPage, page: initial });
  const rebasing = cursor.start !== start;
  const sameCursor = cursor.source === source && cursor.library === library && !rebasing;
  const following = followPage !== undefined && followPage !== cursor.followPage;
  const requested = sameCursor && !following ? Math.min(limit, Math.max(start, cursor.page)) : initial;
  if (!sameCursor || cursor.page !== requested || cursor.followPage !== followPage) setCursor({ source, library, start, followPage, page: requested });
  const sessionRef = useRef<PreviewSession | undefined>(undefined);
  const [publication, setPublication] = useState<PreviewPublication>();
  const publish = useCallback((session: PreviewSession) => {
    const { cache, revision, source, library, coverMode, sharedDocument, count, pages, failed } = session;
    setPublication({ cache, revision, source, library, coverMode, sharedDocument, count, pages: new Map(pages), failed });
  }, []);
  useEffect(() => {
    if (!active || !surface.current) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "100px" });
    observer.observe(surface.current);
    return () => observer.disconnect();
  }, [active]);
  useLayoutEffect(() => {
    if (!source || !active) { setPublication(undefined); return; }
    const retained = cache?.read(source, library, longEdge, previewRevision);
    const session: PreviewSession = { cache, revision: previewRevision, source, library, coverMode, sharedDocument, count: retained?.count, pages: retained?.pages ?? new Map() };
    sessionRef.current = session;
    publish(session);
    return () => {
      session.job?.controller.abort();
      if (sessionRef.current === session) sessionRef.current = undefined;
    };
  }, [cache, previewRevision, source, library, active, coverMode, longEdge, sharedDocument, publish]);
  const valid = active && source && publication?.cache === cache && publication?.revision === previewRevision && publication?.source === source && publication?.library === library && publication?.coverMode === coverMode && publication?.sharedDocument === sharedDocument ? publication : undefined;
  const count = valid?.count;
  // Publish physical page extent once per document/count, not on form edits.
  const countObserver = useRef(onPageCount);
  countObserver.current = onPageCount;
  useEffect(() => {
    if (count !== undefined) countObserver.current?.(count);
  }, [source, count, previewRevision, library]);
  const page = count === undefined ? requested : Math.min(requested, count);
  // Commit the clamp once the physical extent arrives, not on every render.
  useEffect(() => {
    if (count !== undefined && requested > count && count >= start) {
      setCursor(current => current.source === source && current.page > count ? { ...current, page: count } : current);
    }
  }, [count, requested, start, source]);
  const image = valid?.pages.get(page);
  const url = usePersonalImage(image);
  useEffect(() => {
    const session = sessionRef.current;
    if (!source || !active || !session || session.cache !== cache || session.revision !== previewRevision || session.source !== source || session.library !== library || session.coverMode !== coverMode || session.sharedDocument !== sharedDocument || sharedDocument === null) return;
    // Form edits change the browsing window, not the identity of the document.
    // Offscreen tiles keep their rendered pages but release in-flight workers.
    const windowChanged = session.window?.start !== start || session.window?.limit !== limit;
    if (windowChanged) {
      session.window = { start, limit };
      if (session.failed !== undefined) { session.failed = undefined; publish(session); }
    }
    if (!visible || !loadPreview) {
      if (session.job) { session.job.controller.abort(); session.job = undefined; }
      return;
    }
    const max = Math.min(session.count ?? Infinity, limit);
    if (max < start) {
      if (session.job) { session.job.controller.abort(); session.job = undefined; }
      return;
    }
    const target = Math.min(requested, max);
    const blockEnd = Math.min(target + 3, max);
    // The requested page takes priority over speculative thumbnail work.
    const running = session.job;
    if (running && (running.first > max || running.last < start || (!session.pages.has(target) && target !== running.first))) {
      running.controller.abort();
      session.job = undefined;
    }
    if (session.job) return;
    // A retained requested page is complete. Do not reopen an independent
    // document merely to finish speculative neighbors after navigation.
    if (session.pages.has(target) || session.failed !== undefined) return;
    const first = target;
    let last = first;
    while (last < blockEnd && !session.pages.has(last + 1)) last++;
    const controller = new AbortController();
    const job = { first, last, controller };
    session.job = job;
    const current = () => sessionRef.current === session && session.job === job && !controller.signal.aborted;
    void renderReaderFilePreviewBatch(source, library, controller.signal, first, last, longEdge,
      total => { if (current()) {
        if (session.count !== undefined && session.count !== total) session.pages.clear();
        session.count = total;
        cache?.rememberCount(source, library, longEdge, total, previewRevision);
        publish(session);
      } },
      (index, rendered) => {
        if (!current()) return;
        session.pages.set(index, rendered);
        cache?.rememberPage(source, library, longEdge, index, rendered, previewRevision);
        // Bound preview residency independently of the physical browsing extent.
        // Retain only a neighborhood around the active seek batch.
        if (session.pages.size > (coverMode ? 20 : 12)) {
          const farthest = [...session.pages.keys()].sort((a, b) => Math.abs(b - index) - Math.abs(a - index))[0];
          session.pages.delete(farthest);
        }
        publish(session);
      }, sharedDocument ?? undefined).catch(() => { if (current()) session.failed = first; }).finally(() => {
        if (sessionRef.current === session && session.job === job) {
          session.job = undefined;
          publish(session);
        }
      });
  }, [cache, previewRevision, source, library, active, visible, requested, start, limit, coverMode, longEdge, sharedDocument, publication, publish, loadPreview, browsingPdf]);
  // File Info opts into selecting a seek destination. Only the current
  // destination may publish a cover, even when earlier batches finish late.
  useEffect(() => {
    if (disabled || pendingPage === undefined || pendingPage !== page) return;
    if (image) onSelectPage?.(page, image);
    else if (valid?.failed !== undefined) onSeekError?.(page);
  }, [disabled, pendingPage, page, image, valid?.failed, onSelectPage, onSeekError]);
  function step(delta: number) {
    if (!source || disabled) return;
    const next = Math.min(count ?? Infinity, limit, Math.max(start, page)) + delta;
    if (!Number.isSafeInteger(next) || next < start || next > Math.min(count ?? Infinity, limit)) return;
    const session = sessionRef.current;
    if (session && session.failed !== undefined) { session.failed = undefined; publish(session); }
    setCursor({ source, library, start, followPage, page: next });
    onSeekPage?.(next);
  }
  const marked = selected && (!coverMode || (selectedPage === page && page >= start && page <= limit));
  const canChoose = !disabled && !file.unavailable && (!coverMode || Boolean(image && page >= start && page <= limit));
  const hasPreviewPage = count === undefined || count >= start;
  const canReturnToCover = hasCover && !showingCover && (!hasPreviewPage || page <= start);
  // A Work fallback image or an uploaded cover does not establish a PDF page.
  const coverPage = primaryCover && coverUrl === primaryCover && file.coverPage !== undefined &&
    Number.isSafeInteger(file.coverPage) && file.coverPage > 0 && (count === undefined || file.coverPage <= count) ? file.coverPage : undefined;
  const badgePage = showingCover ? coverPage : hasPreviewPage ? page : undefined;
  const publicationBadge = file.gridDetail !== undefined;
  const badge = badgePage !== undefined || count !== undefined ? `${badgePage ?? "—"} / ${count ?? "—"}` : undefined;
  const gridDetail = file.gridDetail ?? file.detail;
  return <div className="reader-files-grid__tile" data-unavailable={file.unavailable || undefined} data-cover-selector={coverMode || undefined} aria-busy={pendingPage !== undefined && !image || undefined}>
    <button type="button" className="reader-files-grid__select" aria-pressed={marked} disabled={!canChoose}
      title={file.name}
      aria-label={coverMode ? `Use ${file.name}, PDF page ${page} as cover` : file.gridDetail || [file.title || file.name, file.detail].filter(Boolean).join(", ")}
      onClick={() => { if (onSelectPage && image) onSelectPage(page, image); else onSelect?.(); }} />
    <div className="reader-files-grid__image">
    <span className="reader-file-preview" ref={surface} aria-hidden="true">
      {showingCover ? <img src={coverUrl} alt="" decoding="async" onError={() => { if (coverUrl) setFailedCovers(previous => [...previous, coverUrl]); }} />
        : url && page >= start ? <img src={url} alt="" decoding="async" />
        : !source || !loadPreview || valid?.failed !== undefined || (count !== undefined && count < start) ? <PdfArtwork deferred={deferFallback} active={active && visible} /> : <SkeletonBlock className="reader-file-preview__skeleton" />}
    </span>
    {source && loadPreview && (hasPreviewPage || hasCover) && <div className="reader-files-grid__navigation" aria-label="Preview page navigation">
      <button type="button" className="reader-files-grid__step reader-files-grid__step--previous"
        aria-label={canReturnToCover ? "Show file cover" : "Previous preview page"}
        title={canReturnToCover ? "Cover" : "Previous"}
        disabled={disabled || showingCover || (!canReturnToCover && page <= start)}
        onClick={() => { if (canReturnToCover) { setBrowsingPdf(false); if (coverPage !== undefined) onSeekPage?.(coverPage); } else step(-1); }}><AppIcon name="chevron-backward" size={18} /></button>
      <button type="button" className="reader-files-grid__step reader-files-grid__step--next"
        aria-label={showingCover ? "Show first PDF preview page" : "Next preview page"}
        title={showingCover ? "First page" : "Next"}
        disabled={disabled || (!showingCover && (!hasPreviewPage || page >= Math.min(count ?? Infinity, limit)))}
        onClick={() => { if (showingCover) { setBrowsingPdf(true); onSeekPage?.(page); } else step(1); }}><AppIcon name="chevron-forward" size={18} /></button>
      {!publicationBadge && <span className="reader-files-grid__page" aria-live="polite">{showingCover ? "Cover" : hasPreviewPage ? `${page} / ${count ?? "—"}` : "PDF"}</span>}
    </div>}
      {publicationBadge && badge && <span className="reader-files-grid__page reader-files-grid__page--publication" aria-live="polite">{badge}</span>}
      {marked && (onClearCover ? (
        <button type="button" className="reader-files-grid__selection file-cover-clear" aria-label="Clear file cover" title="Clear cover" disabled={disabled} onClick={onClearCover}>
          <PanelSelectionMark />
        </button>
      ) : <span className="reader-files-grid__selection"><PanelSelectionMark /></span>)}
    </div>
    {showName && <span className="reader-files-grid__name" title={file.name} aria-hidden="true">{file.title || file.name}</span>}
    {showDetail && gridDetail && <span className="reader-files-grid__detail" aria-hidden="true">{gridDetail}</span>}
    {!publicationBadge && showName && file.title && file.title !== file.name && <span className="reader-files-grid__detail" aria-hidden="true" title={file.name}>{file.name}</span>}
  </div>;
}
