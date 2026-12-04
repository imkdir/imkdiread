import { useEffect, useRef, useState } from "react";
import { PanelBody, PanelFooter, PanelGroupedTable, PanelHeader, PanelNavButton, PanelSegmentedControl, PanelSelectionMark, PanelSurface, PanelTableCell, SkeletonBlock } from "../../ui/panel";
import { catalogueViewOptions, type CatalogueView } from "../../ui/panel/catalogueViewOptions";
import { renderReaderFilePreview, type ReaderPreviewSource } from "../../services/readerFilePreview";
import type { PersonalLibrary } from "../../services/personalLibrary";
import { PdfArtwork } from "../PdfCover";
import "./ReaderFiles.css";

export interface ReaderFileOption { id: string; name: string; detail?: string; unavailable?: boolean; preview?: ReaderPreviewSource }

const fileViewOptions = catalogueViewOptions.map((option) => option.value === "cover" ? { ...option, label: "PDF previews" } : option);

function FilePreview({ source, library, active }: { source?: ReaderPreviewSource; library?: PersonalLibrary; active: boolean }) {
  const surface = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<{ source: ReaderPreviewSource; library?: PersonalLibrary; url?: string }>();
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
    void renderReaderFilePreview(source, library, controller.signal).then((image) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(image);
      setResult({ source, library, url });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ source, library });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setResult((current) => current?.source === source && current.library === library ? undefined : current);
    };
  }, [source, library, active, visible]);
  const current = active && visible && result?.source === source && result?.library === library ? result : undefined;
  return <span className="reader-file-preview" ref={surface}>
    {current?.url ? <img src={current.url} alt="" decoding="async" />
      : !source || current ? <PdfArtwork /> : <SkeletonBlock className="reader-file-preview__skeleton" />}
  </span>;
}

export function ReaderFiles({ files, selected, active, library, onBack, onSelect }: {
  files: ReaderFileOption[]; selected?: string; active: boolean; library?: PersonalLibrary; onBack: () => void; onSelect: (id: string) => void;
}) {
  const [view, setView] = useState<CatalogueView>("list");
  return <PanelSurface>
    <PanelHeader title="Files" leading={<PanelNavButton direction="back" aria-label="Back to Book Info" onClick={onBack} />} />
    <PanelBody gap="md">
      {!files.length ? <p className="plato-page-empty" role="status">No files available.</p> : view === "list" ?
        <PanelGroupedTable>{files.map((file) => <PanelTableCell key={file.id} layout={file.detail ? "stack" : "inline"} className="reader-file-row" title={file.name} subtitle={file.detail}
          aria-pressed={selected === file.id} disabled={file.unavailable} actions={selected === file.id ? <PanelSelectionMark /> : undefined} onClick={() => onSelect(file.id)} />)}</PanelGroupedTable>
        : <div className="reader-files-grid" role="group" aria-label="PDF previews">{files.map((file) => <button key={file.id} type="button" className="reader-files-grid__tile"
          aria-pressed={selected === file.id} disabled={file.unavailable} aria-label={file.detail ? `${file.name}, ${file.detail}` : file.name} onClick={() => onSelect(file.id)}>
          <span className="reader-files-grid__image"><FilePreview source={file.unavailable ? undefined : file.preview} library={library} active={active} />
            {selected === file.id && <span className="reader-files-grid__selection"><PanelSelectionMark /></span>}
          </span>
          <span className="reader-files-grid__name">{file.name}</span>
          {file.detail && <span className="reader-files-grid__detail">{file.detail}</span>}
        </button>)}</div>}
    </PanelBody>
    <PanelFooter trailing={<PanelSegmentedControl aria-label="Files view" options={fileViewOptions} value={view} onChange={setView} />} />
  </PanelSurface>;
}
