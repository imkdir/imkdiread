import { useEffect, useRef, useState } from "react";
import { PanelBody, PanelFooter, PanelGroupedTable, PanelHeader, PanelNavButton, PanelSegmentedControl, PanelSelectionMark, PanelSurface, SkeletonBlock } from "../../ui/panel";
import { catalogueViewOptions, type CatalogueView } from "../../ui/panel/catalogueViewOptions";
import { renderReaderFilePreview, type ReaderPreviewSource } from "../../services/readerFilePreview";
import type { PersonalLibrary } from "../../services/personalLibrary";
import { AppIcon } from "../AppIcon";
import { PdfArtwork } from "../PdfCover";
import "./ReaderFiles.css";

export interface ReaderFileOption { id: string; name: string; detail?: string; unavailable?: boolean; preview?: ReaderPreviewSource }

const fileViewOptions = catalogueViewOptions.map((option) => option.value === "cover" ? { ...option, label: "PDF previews" } : option);

type PreviewPosition = { source: ReaderPreviewSource; library?: PersonalLibrary; page: number; count: number };
type PreviewResult = { image?: File; source: ReaderPreviewSource; library?: PersonalLibrary; requested: number; page?: number; count?: number; url?: string };

export function ReaderFilePreviewTile({ file, library, active, selected, startPage = 1, pageLimit, selectedPage, onSelect, onSelectPage, disabled = false }: {
  file: ReaderFileOption; library?: PersonalLibrary; active: boolean; selected: boolean; startPage?: number; pageLimit?: number;
  selectedPage?: number; onSelect?: () => void; onSelectPage?: (page: number, image: File) => void; disabled?: boolean;
}) {
  const source = file.unavailable ? undefined : file.preview;
  const start = Math.max(1, Math.trunc(startPage) || 1);
  const limit = pageLimit === undefined ? Infinity : start + pageLimit - 1;
  const initial = selectedPage !== undefined && selectedPage >= start && selectedPage <= limit ? selectedPage : start;
  const coverMode = Boolean(onSelectPage);
  const surface = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState<PreviewPosition>();
  const [result, setResult] = useState<PreviewResult>();
  const currentPosition = position?.source === source && position?.library === library ? position : undefined;
  // Restore the chosen page on first presentation, but a changed Page one
  // explicitly rebases the browsing cursor. The chosen cover remains independent.
  const [basis, setBasis] = useState({ start, initial, source });
  const rebasing = basis.start !== start;
  if (rebasing || basis.source !== source) {
    setBasis({ start, initial: rebasing ? start : initial, source });
    setPosition(undefined);
  }
  const requested = rebasing ? start : basis.source !== source ? initial : currentPosition?.page ?? basis.initial;
  useEffect(() => {
    if (!active || !surface.current) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "100px" });
    observer.observe(surface.current);
    return () => observer.disconnect();
  }, [active]);
  useEffect(() => {
    if (!source || !active || !visible) return;
    const controller = new AbortController();
    let url: string | undefined;
    void renderReaderFilePreview(source, library, controller.signal, requested, coverMode ? 800 : 320).then(({ image, pageNumber, pageCount }) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(image);
      setResult({ source, library, requested, page: pageNumber, count: pageCount, url, image });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ source, library, requested });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setResult((current) => current?.source === source && current.library === library && current.requested === requested ? undefined : current);
    };
  }, [source, library, active, visible, requested, coverMode]);
  const current = active && visible && result?.source === source && result?.library === library && result?.requested === requested ? result : undefined;
  const page = current?.page ?? requested;
  const count = current?.count ?? currentPosition?.count;
  function step(delta: number) {
    if (!source || !current || count === undefined) return;
    const next = page + delta;
    if (next >= start && next <= Math.min(count, limit)) setPosition({ source, library, page: next, count });
  }
  const marked = selected && (!coverMode || (selectedPage === page && page >= start && page <= limit));
  const canChoose = !disabled && !file.unavailable && (!coverMode || Boolean(current?.image && page >= start && page <= limit));
  return <div className="reader-files-grid__tile" data-unavailable={file.unavailable || undefined}>
    <button type="button" className="reader-files-grid__select" aria-pressed={marked} disabled={!canChoose}
      aria-label={coverMode ? `Use ${file.name}, PDF page ${page} as cover` : file.detail ? `${file.name}, ${file.detail}` : file.name}
      onClick={() => { if (onSelectPage && current?.image) onSelectPage(page, current.image); else onSelect?.(); }} />
    <div className="reader-files-grid__image">
    <span className="reader-file-preview" ref={surface} aria-hidden="true">
      {current?.url && page >= start ? <img src={current.url} alt="" decoding="async" />
        : !source || current ? <PdfArtwork /> : <SkeletonBlock className="reader-file-preview__skeleton" />}
    </span>
    {source && count !== undefined && count > start && <div className="reader-files-grid__navigation" aria-label="Preview page navigation">
      <button type="button" className="reader-files-grid__step reader-files-grid__step--previous" aria-label="Previous preview page" title={`Previous page (${page} of ${count})`} disabled={disabled || !current || page <= start} onClick={() => step(-1)}><AppIcon name="chevron-backward" size={18} /></button>
      <button type="button" className="reader-files-grid__step reader-files-grid__step--next" aria-label="Next preview page" title={`Next page (${page} of ${count})`} disabled={disabled || !current || page >= Math.min(count, limit)} onClick={() => step(1)}><AppIcon name="chevron-forward" size={18} /></button>
      <span className="reader-files-grid__page" aria-live="polite">{page} / {Math.min(count, limit)}</span>
    </div>}
      {marked && <span className="reader-files-grid__selection"><PanelSelectionMark /></span>}
    </div>
    <span className="reader-files-grid__name" aria-hidden="true">{file.name}</span>
    {file.detail && <span className="reader-files-grid__detail" aria-hidden="true">{file.detail}</span>}
  </div>;
}

function FileRow({ file, selected, onSelect }: { file: ReaderFileOption; selected: boolean; onSelect: () => void }) {
  return <button type="button" className="plato-table-cell plato-table-cell--interactive reader-file-row" aria-pressed={selected} disabled={file.unavailable} onClick={onSelect}>
    <span className="reader-file-row__label">
      <span className="plato-table-cell__title">{file.name}</span>
      {file.detail && <span className="plato-table-cell__subtitle">{file.detail}</span>}
    </span>
    {selected && <span className="reader-file-row__selection"><PanelSelectionMark /></span>}
  </button>;
}

export function ReaderFiles({ files, selected, active, library, onBack, onSelect }: {
  files: ReaderFileOption[]; selected?: string; active: boolean; library?: PersonalLibrary; onBack: () => void; onSelect: (id: string) => void;
}) {
  const [view, setView] = useState<CatalogueView>("list");
  return <PanelSurface>
    <PanelHeader title="Files" leading={<PanelNavButton direction="back" aria-label="Back to Book Info" onClick={onBack} />} />
    <PanelBody gap="md">
      {!files.length ? <p className="plato-page-empty" role="status">No files available.</p> : view === "list" ?
        <PanelGroupedTable>{files.map((file) => <FileRow key={file.id} file={file} selected={selected === file.id} onSelect={() => onSelect(file.id)} />)}</PanelGroupedTable>
        : <div className="reader-files-grid" role="group" aria-label="PDF previews">{files.map((file) => <ReaderFilePreviewTile key={file.id} file={file} library={library} active={active} selected={selected === file.id} onSelect={() => onSelect(file.id)} />)}</div>}
    </PanelBody>
    <PanelFooter trailing={<PanelSegmentedControl aria-label="Files view" options={fileViewOptions} value={view} onChange={setView} />} />
  </PanelSurface>;
}
