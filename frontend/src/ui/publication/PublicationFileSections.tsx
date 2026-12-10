import type { ReactElement } from "react";
import type { PublicationCoverComponent } from "./publicationCoverContract";
import { PanelGroupedTable, PanelSection, PanelSectionHeader, PanelSelectionMark } from "../panel";
import "./PublicationFileSections.css";

type PublicationFileRowContent = {
  name: string; title?: string; detail?: string; unavailable?: boolean;
  coverUrl?: string; fallbackCoverUrl?: string;
};

export function PublicationFileRow({ file, selected, showCover, onSelect, Cover }: { Cover: PublicationCoverComponent; file: PublicationFileRowContent; selected: boolean; showCover: boolean; onSelect: () => void }) {
  return <button type="button" className={"plato-table-cell plato-table-cell--interactive reader-file-row" + (showCover ? " reader-file-row--with-cover" : "")} aria-pressed={selected} disabled={file.unavailable} onClick={onSelect}>
    {showCover && <span className="reader-file-row__cover" aria-hidden="true"><Cover source={file.coverUrl} fallback={file.fallbackCoverUrl} /></span>}
    <span className="reader-file-row__label">
      <span className="plato-table-cell__title" title={file.name}>{file.title ?? file.name}</span>
      {file.detail && <span className="plato-table-cell__subtitle">{file.detail}</span>}
    </span>
    {selected && <span className="reader-file-row__selection"><PanelSelectionMark /></span>}
  </button>;
}

/** Renders an already-grouped inventory. Callers retain selection and preview lifetimes. */
export function PublicationFileSections<T>({ sections, view, renderRow, renderPreview }: {
  sections: readonly { key: string; label: string; files: readonly T[] }[];
  view: "list" | "cover";
  renderRow: (file: T) => ReactElement; renderPreview: (file: T) => ReactElement;
}) {
  return <>{sections.map(section => <PanelSection key={section.key} aria-label={section.label}>
    <PanelSectionHeader title={section.label} className="reader-files-section-header" />
    {view === "list" ? <PanelGroupedTable>{section.files.map(renderRow)}</PanelGroupedTable>
      : <div className="reader-files-grid" role="group" aria-label={`${section.label} PDF previews`}>{section.files.map(renderPreview)}</div>}
  </PanelSection>)}</>;
}
