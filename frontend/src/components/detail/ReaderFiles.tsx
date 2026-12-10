import { CollectionEmpty } from "../../ui/collection";
import { associationIdentityKey, type FileAssociationIdentity } from "../../../../shared/fileAssociation.mjs";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { ReaderPreviewNavigation } from "./ReaderPreviewNavigation";
import { PanelBody, PanelFooter, PanelGroupedTable, PanelHeader, PanelNavButton, PanelSection, PanelSectionHeader, PanelSegmentedControl, PanelSelectionMark, PanelSurface } from "../../ui/panel";
import type { SegmentedOption } from "../../ui/panel/PanelControls";
import type { PersonalLibrary } from "../../services/personalLibrary";
import { PdfCover } from "../PdfCover";
import { ReaderFilePreviewTile } from "./ReaderFilePreviewTile";
import { readerFileSections, type ReaderFileOption, type ReaderFileChoice } from "./readerFileSections";
import "./ReaderFiles.css";

type FileView = "list" | "cover";
const fileViewOptions: ReadonlyArray<SegmentedOption<FileView>> = [
  { value: "list", label: "List", icon: "list", iconSize: 16 },
  { value: "cover", label: "PDF previews", icon: "book-closed", iconSize: 16 },
];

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

export function ReaderFiles({ workTitle, files, selected, active, library, showFileCovers = true, onBack, onSelect }: {
  workTitle: string; files: ReaderFileChoice[]; selected?: FileAssociationIdentity; active: boolean; library?: PersonalLibrary; showFileCovers?: boolean;
  onBack: () => void; onSelect: (identity: FileAssociationIdentity) => void;
}) {
  const [view, setView] = useState<FileView>("list");
  const navigation = useContext(ReaderPreviewNavigation);
  const latest = useRef(navigation);
  latest.current = navigation;
  const timer = useRef<number | undefined>(undefined);
  const selectedKey = selected && associationIdentityKey(selected);
  const viewerKey = navigation?.viewerKey;
  // A private source keeps its identity while the reader is obtaining the Blob.
  const seekIdentity = typeof navigation?.source === "object" ? navigation.source : viewerKey;
  useLayoutEffect(() => () => window.clearTimeout(timer.current), [active, view, selectedKey, seekIdentity]);
  function seekPreview(file: ReaderFileChoice, page: number) {
    if (!active || view !== "cover" || associationIdentityKey(file.association) !== selectedKey || !navigation) return;
    const id = file.association.associationId;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const current = latest.current;
      if (current && current.associationId === id &&
          (current.viewerKey === viewerKey || (typeof seekIdentity === "object" && current.source === seekIdentity))) current.seek(id, page);
    }, 300);
  }
  const characters = Array.from(workTitle.trim() || "Untitled");
  const title = characters.length > 20 ? `${characters.slice(0, 19).join("")}…` : characters.join("");
  const sections = readerFileSections(files);
  return <PanelSurface>
    <PanelHeader title={<span title={workTitle} aria-label={workTitle}>{title}</span>} leading={<PanelNavButton direction="back" aria-label="Back to Work Info" onClick={onBack} />} />
    <PanelBody gap="md">
      {!files.length ? <CollectionEmpty>No files available.</CollectionEmpty> : sections.map(section =>
        <PanelSection key={section.key} aria-label={section.label}>
          <PanelSectionHeader title={section.label} className="reader-files-section-header" />
          {view === "list" ? <PanelGroupedTable>{section.files.map(file => <FileRow key={associationIdentityKey(file.association)} file={file} selected={selectedKey === associationIdentityKey(file.association)} showCover={showFileCovers} onSelect={() => onSelect(file.association)} />)}</PanelGroupedTable>
            : <div className="reader-files-grid" role="group" aria-label={`${section.label} PDF previews`}>{section.files.map(file => <ReaderFilePreviewTile key={associationIdentityKey(file.association)} file={file} library={library} previewRevision={file.previewRevision} active={active} loadPreview={files.length <= 1 || selectedKey === associationIdentityKey(file.association)} startPage={file.startPage} showName={false} showDetail selected={selectedKey === associationIdentityKey(file.association)} onSelect={() => onSelect(file.association)} onSeekPage={page => seekPreview(file, page)} />)}</div>}
        </PanelSection>)}
    </PanelBody>
    <PanelFooter trailing={<PanelSegmentedControl aria-label="Files view" options={fileViewOptions} value={view} onChange={setView} />} />
  </PanelSurface>;
}
