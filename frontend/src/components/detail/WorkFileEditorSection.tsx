import type { ReactNode } from "react";
import { PanelFormField, PanelGroupedTable, PanelTableCell } from "../../ui/panel";
import { AppIcon } from "../../ui/icon/AppIcon";
import "./WorkFileEditorSection.css";

/** Shared Work file-list presentation. Association identity, availability and actions are supplied by the editor. */
export function WorkFileEditorSection({ children, afterTable }: { children: ReactNode; afterTable?: ReactNode }) {
  return <PanelFormField as="section" label="Files">
    <PanelGroupedTable>{children}</PanelGroupedTable>
    {afterTable}
  </PanelFormField>;
}

export function WorkFileEditorRow({ title, subtitle, available, disabled, onOpen, removal }: {
  title: ReactNode; subtitle?: ReactNode; available: boolean; disabled?: boolean;
  onOpen?: () => void; removal: ReactNode;
}) {
  return <div className="catalogue-file-entry catalogue-file-entry--removable">
    <PanelTableCell layout="stack" className={`catalogue-file-row${available ? "" : " catalogue-file-row--unavailable"}`}
      title={title} subtitle={subtitle} actions={onOpen && <AppIcon name="chevron-forward" size={16} />}
      disabled={disabled} onClick={onOpen} />
    {removal}
  </div>;
}

export function WorkFileEditorAddRow({ kind, disabled, onClick }: {
  kind: "library" | "upload"; disabled?: boolean; onClick: () => void;
}) {
  return <PanelTableCell className="catalogue-file-row catalogue-file-row--upload"
    icon={<span className="catalogue-file-action"><AppIcon name={kind === "library" ? "books-vertical" : "upload"} size={20} /></span>}
    title={kind === "library" ? "Choose from Library" : "Upload file"} disabled={disabled} onClick={onClick} />;
}
