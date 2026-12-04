import { useState } from "react";
import { PanelBody, PanelButton, PanelGroupedTable, PanelHeader, PanelNavButton, PanelSelectionMark, PanelSurface, PanelTableCell } from "../../ui/panel";

export interface ReaderFileOption { id: string; name: string; detail?: string; unavailable?: boolean }
export function ReaderFiles({ files, selected, onBack, onConfirm }: { files: ReaderFileOption[]; selected?: string; onBack: () => void; onConfirm: (id: string) => void }) {
  const [choice, setChoice] = useState(selected);
  const valid = files.some((file) => file.id === choice && !file.unavailable);
  return <PanelSurface>
    <PanelHeader title="Files" leading={<PanelNavButton direction="back" aria-label="Back to Book Info" onClick={onBack} />}
      trailing={<PanelButton variant="icon" bordered icon="check" aria-label="Confirm file" title="Confirm" disabled={!valid} onClick={() => { if (choice && valid) onConfirm(choice); }} />} />
    <PanelBody gap="md">
      <PanelGroupedTable>{files.map((file) => <PanelTableCell key={file.id} layout={file.detail ? "stack" : "inline"} className="reader-file-row" title={file.name} subtitle={file.detail}
        aria-pressed={choice === file.id} disabled={file.unavailable} actions={choice === file.id ? <PanelSelectionMark /> : undefined} onClick={() => setChoice(file.id)} />)}</PanelGroupedTable>
      {!files.length && <p className="plato-page-empty" role="status">No files available.</p>}
    </PanelBody>
  </PanelSurface>;
}
