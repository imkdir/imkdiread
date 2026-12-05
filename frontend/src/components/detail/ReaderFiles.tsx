import { useCallback, useEffect, useRef, useState } from "react";
import { PanelBody, PanelFooter, PanelGroupedTable, PanelHeader, PanelNavButton, PanelSection, PanelSectionHeader, PanelSegmentedControl, PanelSelectionMark, PanelSurface, SkeletonBlock } from "../../ui/panel";
import { catalogueViewOptions, type CatalogueView } from "../../ui/panel/catalogueViewOptions";
import { renderReaderFilePreviewBatch, type ReaderPreviewSource } from "../../services/readerFilePreview";
import { usePersonalImage } from "../../hooks/usePersonalImage";
import type { PersonalLibrary } from "../../services/personalLibrary";
import { AppIcon } from "../AppIcon";
import { PdfArtwork, PdfCover } from "../PdfCover";
import "./ReaderFiles.css";

export interface ReaderFileOption {
  id: string;
  name: string;
  title?: string;
  detail?: string;
  gridDetail?: string;
  group?: "Volumes" | "Parts" | "Editions" | "Files";
  edition?: string;
  volumeIndex?: number;
  partIndex?: number;
  coverPage?: number;
  unavailable?: boolean;
  preview?: ReaderPreviewSource;
  coverUrl?: string;
  fallbackCoverUrl?: string;
  startPage?: number;
}

const fileViewOptions = catalogueViewOptions.map((option) => option.value === "cover" ? { ...option, label: "PDF previews" } : option);

type PreviewJob = { first: number; last: number; controller: AbortController };
type PreviewPublication = { source: ReaderPreviewSource; library?: PersonalLibrary; coverMode: boolean;
  count?: number; pages: ReadonlyMap<number, File>; failed?: number };
type PreviewSession = Omit<PreviewPublication, "pages"> & { pages: Map<number, File>; job?: PreviewJob; window?: { start: number; limit: number } };

export function ReaderFilePreviewTile({ file, library, active, selected, startPage = 1, pageLimit, selectedPage, onSelect, onSelectPage, onClearCover, onPageCount, disabled = false, showName = true, showDetail = showName, deferFallback = false, pendingPage, onSeekPage, onSeekError }: {
  file: ReaderFileOption; library?: PersonalLibrary; active: boolean; selected: boolean; startPage?: number; pageLimit?: number;
  selectedPage?: number; onSelect?: () => void; onSelectPage?: (page: number, image: File) => void; onClearCover?: () => void; onPageCount?: (count: number) => void;
  disabled?: boolean; showName?: boolean; showDetail?: boolean; deferFallback?: boolean;
  pendingPage?: number; onSeekPage?: (page: number) => void; onSeekError?: (page: number) => void;
}) {
  const source = file.unavailable ? undefined : file.preview;
  const start = Math.max(1, Math.trunc(startPage) || 1);
  const limit = pageLimit === undefined ? Infinity : start + pageLimit - 1;
  const initial = selectedPage !== undefined && selectedPage >= start && selectedPage <= limit ? selectedPage : start;
  const coverMode = Boolean(onSelectPage);
  const primaryCover = usePersonalImage(!coverMode ? file.coverUrl : undefined);
  const fallbackCover = usePersonalImage(!coverMode && file.fallbackCoverUrl !== file.coverUrl ? file.fallbackCoverUrl : undefined);
  const [failedCovers, setFailedCovers] = useState<string[]>([]);
  const coverUrl = [primaryCover, fallbackCover].find(url => url && !failedCovers.includes(url));
  const [browsingPdf, setBrowsingPdf] = useState(false);
  const hasCover = Boolean(coverUrl);
  const showingCover = hasCover && !browsingPdf;
  const surface = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [cursor, setCursor] = useState({ source, library, start, page: initial });
  const rebasing = cursor.start !== start;
  const sameCursor = cursor.source === source && cursor.library === library && !rebasing;
  const requested = sameCursor ? Math.min(limit, Math.max(start, cursor.page)) : rebasing ? start : initial;
  if (!sameCursor || cursor.page !== requested) setCursor({ source, library, start, page: requested });
  const sessionRef = useRef<PreviewSession | undefined>(undefined);
  const [publication, setPublication] = useState<PreviewPublication>();
  const publish = useCallback((session: PreviewSession) => {
    const { source, library, coverMode, count, pages, failed } = session;
    setPublication({ source, library, coverMode, count, pages: new Map(pages), failed });
  }, []);
  useEffect(() => {
    if (!active || !surface.current) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "100px" });
    observer.observe(surface.current);
    return () => observer.disconnect();
  }, [active]);
  useEffect(() => {
    if (!source || !active) { setPublication(undefined); return; }
    const session: PreviewSession = { source, library, coverMode, pages: new Map() };
    sessionRef.current = session;
    publish(session);
    return () => {
      session.job?.controller.abort();
      if (sessionRef.current === session) sessionRef.current = undefined;
    };
  }, [source, library, active, coverMode, publish]);
  const valid = active && publication?.source === source && publication?.library === library && publication?.coverMode === coverMode ? publication : undefined;
  const count = valid?.count;
  // Publish physical page extent once per document/count, not on form edits.
  const countObserver = useRef(onPageCount);
  countObserver.current = onPageCount;
  useEffect(() => {
    if (count !== undefined) countObserver.current?.(count);
  }, [source, count]);
  const page = count === undefined ? requested : Math.min(requested, count);
  const image = valid?.pages.get(page);
  const url = usePersonalImage(image);
  useEffect(() => {
    const session = sessionRef.current;
    if (!source || !active || !session || session.source !== source || session.library !== library || session.coverMode !== coverMode) return;
    // Form edits change the browsing window, not the identity of the document.
    // Offscreen tiles keep their rendered pages but release in-flight workers.
    const windowChanged = session.window?.start !== start || session.window?.limit !== limit;
    if (windowChanged) {
      session.window = { start, limit };
      if (session.failed !== undefined) { session.failed = undefined; publish(session); }
    }
    if (!visible) {
      if (session.job) { session.job.controller.abort(); session.job = undefined; }
      return;
    }
    const max = Math.min(session.count ?? Infinity, limit);
    if (max < start) {
      if (session.job) { session.job.controller.abort(); session.job = undefined; }
      return;
    }
    const target = Math.min(requested, max);
    const block = start + Math.floor((target - start) / 4) * 4;
    const blockEnd = Math.min(block + 3, max);
    // Keep a useful in-flight batch. A rapid seek beyond its end invalidates it;
    // a backward seek into an uncached earlier batch also takes precedence.
    const running = session.job;
    if (running && (running.first > max || running.last < start || (target > running.last && !session.pages.has(target)) || (target < running.first && !session.pages.has(target)))) {
      running.controller.abort();
      session.job = undefined;
    }
    if (session.job) return;
    const firstMissing = (from: number, to: number) => {
      for (let p = from; p <= to; p++) if (!session.pages.has(p)) return p;
      return undefined;
    };
    let first = firstMissing(block, blockEnd);
    let last = blockEnd;
    if (first === undefined && target >= blockEnd - 1 && blockEnd < max) {
      last = Math.min(blockEnd + 4, max);
      first = firstMissing(blockEnd + 1, last);
    }
    if (first === undefined || session.failed !== undefined) return;
    const controller = new AbortController();
    const job = { first, last, controller };
    session.job = job;
    const current = () => sessionRef.current === session && session.job === job && !controller.signal.aborted;
    void renderReaderFilePreviewBatch(source, library, controller.signal, first, last, coverMode ? 800 : 320,
      total => { if (current()) { session.count = total; publish(session); } },
      (index, rendered) => {
        if (!current()) return;
        session.pages.set(index, rendered);
        // Bound preview residency independently of the physical browsing extent.
        // Retain only a neighborhood around the active seek batch.
        if (session.pages.size > (coverMode ? 20 : 12)) {
          const farthest = [...session.pages.keys()].sort((a, b) => Math.abs(b - index) - Math.abs(a - index))[0];
          session.pages.delete(farthest);
        }
        publish(session);
      }).catch(() => { if (current()) session.failed = first; }).finally(() => {
        if (sessionRef.current === session && session.job === job) {
          session.job = undefined;
          publish(session);
        }
      });
  }, [source, library, active, visible, requested, start, limit, coverMode, publication, publish]);
  // File Info opts into selecting a seek destination. Only the current
  // destination may publish a cover, even when earlier batches finish late.
  useEffect(() => {
    if (disabled || pendingPage === undefined || pendingPage !== page) return;
    if (image) onSelectPage?.(page, image);
    else if (valid?.failed !== undefined) onSeekError?.(page);
  }, [disabled, pendingPage, page, image, valid?.failed, onSelectPage, onSeekError]);
  function step(delta: number) {
    if (!source || count === undefined || disabled) return;
    const next = Math.min(count, limit, Math.max(start, page)) + delta;
    if (next < start || next > Math.min(count, limit)) return;
    const session = sessionRef.current;
    if (session && session.failed !== undefined) { session.failed = undefined; publish(session); }
    setCursor({ source, library, start, page: next });
    onSeekPage?.(next);
  }
  const marked = selected && (!coverMode || (selectedPage === page && page >= start && page <= limit));
  const canChoose = !disabled && !file.unavailable && (!coverMode || Boolean(image && page >= start && page <= limit));
  const hasPreviewPage = count !== undefined && count >= start;
  const canReturnToCover = hasCover && !showingCover && (!hasPreviewPage || page <= start);
  // A Work fallback image or an uploaded cover does not establish a PDF page.
  const coverPage = primaryCover && coverUrl === primaryCover && file.coverPage !== undefined &&
    Number.isSafeInteger(file.coverPage) && file.coverPage > 0 && (count === undefined || file.coverPage <= count) ? file.coverPage : undefined;
  const badgePage = showingCover ? coverPage : hasPreviewPage ? page : undefined;
  const publicationBadge = file.gridDetail !== undefined;
  const badge = badgePage !== undefined || count !== undefined ? `${badgePage ?? "—"} / ${count ?? "—"}` : undefined;
  const gridDetail = file.gridDetail ?? file.detail;
  return <div className="reader-files-grid__tile" data-unavailable={file.unavailable || undefined} aria-busy={pendingPage !== undefined && !image || undefined}>
    <button type="button" className="reader-files-grid__select" aria-pressed={marked} disabled={!canChoose}
      title={file.name}
      aria-label={coverMode ? `Use ${file.name}, PDF page ${page} as cover` : file.gridDetail || [file.title || file.name, file.detail].filter(Boolean).join(", ")}
      onClick={() => { if (onSelectPage && image) onSelectPage(page, image); else onSelect?.(); }} />
    <div className="reader-files-grid__image">
    <span className="reader-file-preview" ref={surface} aria-hidden="true">
      {showingCover ? <img src={coverUrl} alt="" decoding="async" onError={() => { if (coverUrl) setFailedCovers(previous => [...previous, coverUrl]); }} />
        : url && page >= start ? <img src={url} alt="" decoding="async" />
        : !source || valid?.failed !== undefined || (count !== undefined && count < start) ? <PdfArtwork deferred={deferFallback} active={active && visible} /> : <SkeletonBlock className="reader-file-preview__skeleton" />}
    </span>
    {source && (hasPreviewPage || hasCover) && <div className="reader-files-grid__navigation" aria-label="Preview page navigation">
      <button type="button" className="reader-files-grid__step reader-files-grid__step--previous"
        aria-label={canReturnToCover ? "Show file cover" : "Previous preview page"}
        title={canReturnToCover ? "Show file cover" : `Previous page (${page} of ${count})`}
        disabled={disabled || showingCover || (!canReturnToCover && page <= start)}
        onClick={() => { if (canReturnToCover) setBrowsingPdf(false); else step(-1); }}><AppIcon name="chevron-backward" size={18} /></button>
      <button type="button" className="reader-files-grid__step reader-files-grid__step--next"
        aria-label={showingCover ? "Show first PDF preview page" : "Next preview page"}
        title={showingCover ? "Show first PDF preview page" : `Next page (${page} of ${count})`}
        disabled={disabled || (!showingCover && (!hasPreviewPage || page >= Math.min(count, limit)))}
        onClick={() => { if (showingCover) setBrowsingPdf(true); else step(1); }}><AppIcon name="chevron-forward" size={18} /></button>
      {!publicationBadge && <span className="reader-files-grid__page" aria-live="polite">{showingCover ? "Cover" : hasPreviewPage ? `${page} / ${count}` : "PDF"}</span>}
    </div>}
      {publicationBadge && badge && <span className="reader-files-grid__page reader-files-grid__page--publication" aria-live="polite">{badge}</span>}
      {marked && (onClearCover ? (
        <button type="button" className="reader-files-grid__selection file-cover-clear" aria-label="Clear file cover" title="Clear file cover" disabled={disabled} onClick={onClearCover}>
          <PanelSelectionMark />
        </button>
      ) : <span className="reader-files-grid__selection"><PanelSelectionMark /></span>)}
    </div>
    {showName && <span className="reader-files-grid__name" title={file.name} aria-hidden="true">{file.title || file.name}</span>}
    {showDetail && gridDetail && <span className="reader-files-grid__detail" aria-hidden="true">{gridDetail}</span>}
    {!publicationBadge && showName && file.title && file.title !== file.name && <span className="reader-files-grid__detail" aria-hidden="true" title={file.name}>{file.name}</span>}
  </div>;
}

function FileRow({ file, selected, showCover, onSelect }: { file: ReaderFileOption; selected: boolean; showCover: boolean; onSelect: () => void }) {
  return <button type="button" className={"plato-table-cell plato-table-cell--interactive reader-file-row" + (showCover ? " reader-file-row--with-cover" : "")} aria-pressed={selected} disabled={file.unavailable} onClick={onSelect}>
    {showCover && <span className="reader-file-row__cover" aria-hidden="true"><PdfCover source={file.coverUrl} fallback={file.fallbackCoverUrl} /></span>}
    <span className="reader-file-row__label">
      <span className="plato-table-cell__title" title={file.name}>{file.title ?? file.name}</span>
      {file.detail && <span className="plato-table-cell__subtitle">{file.detail}</span>}
    </span>
    {selected && <span className="reader-file-row__selection"><PanelSelectionMark /></span>}
  </button>;
}

type ReaderFileSection = { key: string; label: string; files: ReaderFileOption[] };

function readerFileSections(files: ReaderFileOption[]): ReaderFileSection[] {
  const compareFiles = (a: ReaderFileOption, b: ReaderFileOption) =>
    (a.volumeIndex ?? 0) - (b.volumeIndex ?? 0) || (a.partIndex ?? 0) - (b.partIndex ?? 0) ||
    (a.title ?? a.name).localeCompare(b.title ?? b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id);
  // Once a named edition has volumes or parts, every named edition owns a
  // section, including single-file editions. Unnamed files retain their
  // structural sections. Each association is admitted exactly once.
  const groupByEdition = files.some(file => file.edition?.trim() && ((file.volumeIndex ?? 0) > 0 || (file.partIndex ?? 0) > 0));
  const editions = new Map<string, ReaderFileSection>();
  const remaining = new Map<string, ReaderFileSection>();
  for (const file of files) {
    const edition = file.edition?.trim();
    if (groupByEdition && edition) {
      const key = edition.toLocaleLowerCase();
      const section = editions.get(key) ?? { key: `edition:${key}`, label: edition, files: [] };
      section.files.push(file);
      editions.set(key, section);
    } else {
      const label = file.group ?? "Files";
      const section = remaining.get(label) ?? { key: `group:${label}`, label, files: [] };
      section.files.push(file);
      remaining.set(label, section);
    }
  }
  const sections = [...Array.from(editions.values()).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    ...["Editions", "Volumes", "Parts", "Files"].flatMap(label => {
      const section = remaining.get(label);
      return section ? [section] : [];
    })];
  for (const section of sections) section.files.sort(compareFiles);
  return sections;
}

export function ReaderFiles({ workTitle, files, selected, active, library, showFileCovers = true, onBack, onSelect }: {
  workTitle: string; files: ReaderFileOption[]; selected?: string; active: boolean; library?: PersonalLibrary; showFileCovers?: boolean;
  onBack: () => void; onSelect: (id: string) => void;
}) {
  const [view, setView] = useState<CatalogueView>("list");
  const characters = Array.from(workTitle.trim() || "Untitled");
  const title = characters.length > 20 ? `${characters.slice(0, 19).join("")}…` : characters.join("");
  const sections = readerFileSections(files);
  return <PanelSurface>
    <PanelHeader title={<span title={workTitle} aria-label={workTitle}>{title}</span>} leading={<PanelNavButton direction="back" aria-label="Back to Work Info" onClick={onBack} />} />
    <PanelBody gap="md">
      {!files.length ? <p className="plato-page-empty" role="status">No files available.</p> : sections.map(section =>
        <PanelSection key={section.key} aria-label={section.label}>
          <PanelSectionHeader title={section.label} className="reader-files-section-header" />
          {view === "list" ? <PanelGroupedTable>{section.files.map(file => <FileRow key={file.id} file={file} selected={selected === file.id} showCover={showFileCovers} onSelect={() => onSelect(file.id)} />)}</PanelGroupedTable>
            : <div className="reader-files-grid" role="group" aria-label={`${section.label} PDF previews`}>{section.files.map(file => <ReaderFilePreviewTile key={file.id} file={file} library={library} active={active} startPage={file.startPage} showName={false} showDetail selected={selected === file.id} onSelect={() => onSelect(file.id)} />)}</div>}
        </PanelSection>)}
    </PanelBody>
    <PanelFooter trailing={<PanelSegmentedControl aria-label="Files view" options={fileViewOptions} value={view} onChange={setView} />} />
  </PanelSurface>;
}
