import type { ReactNode } from "react";
import { PanelButton, PanelFormField, PanelGroupedTable, PanelTableCell } from "../../ui/panel";
import { AppIcon } from "../../ui/icon";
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

/** Same file-row geometry, with only the action admitted by this upload phase. */
export function WorkFileUploadRow({ filename, phase, onCancel, actions }: {
  filename: string; phase: "queued" | "uploading" | "checking" | "cancelling" | "unconfirmed";
  onCancel?: () => void; actions?: ReactNode;
}) {
  const busy = phase === "uploading" || phase === "checking" || phase === "cancelling";
  const label = phase === "queued" ? "Queued" : phase === "uploading" ? "Uploading" : phase === "checking" ? "Checking upload" : phase === "cancelling" ? "Cancelling" : "Upload outcome unconfirmed";
  return <div className="catalogue-file-entry catalogue-file-entry--removable" aria-busy={busy || undefined}>
    <PanelTableCell layout="stack" className="catalogue-file-row" title={filename}
      subtitle={phase === "unconfirmed" ? label : undefined}
      actions={onCancel ? <PanelButton variant="borderless" icon="close" aria-label={`Cancel upload of ${filename}`} title="Cancel upload" onClick={onCancel} /> : actions} />
    <span className="catalogue-file-action catalogue-file-upload-indicator" role="status" aria-label={label} title={label}>
      {busy ? <span className="plato-btn__activity" style={{ width: 20, height: 20 }} aria-hidden="true" /> : <AppIcon name="upload" size={20} />}
    </span>
  </div>;
}
