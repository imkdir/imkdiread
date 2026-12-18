import type { ComponentProps } from "react";
import type { LibraryPdf } from "../../domain/catalogue";
import type { libraryFilePickerInventory } from "./libraryFilePickerInventory";
import { CollectionEmpty, CollectionSearch } from "../../ui/collection";
import { PanelBody, PanelButton, PanelGroupedTable, PanelTableSkeleton, PanelHeader, PanelNavButton, PanelSelectionMark, PanelSurface, PanelIssue } from "../../ui/panel";
import { LibraryFileRow, libraryFileMatches } from "../LibraryFileRow";

/** Both editors render the same selection rows, while owning their distinct commit policies. */
export function LibraryFilePickerBody({ inventory, filter, onFilterChange, selected, onToggle, disabled, pendingWhenEmpty = false, keepEmptyTable = false }: {
  inventory: ReturnType<typeof libraryFilePickerInventory>;
  filter: string;
  onFilterChange: (value: string) => void;
  selected: readonly string[];
  onToggle: (fileId: string) => void;
  disabled?: boolean;
  pendingWhenEmpty?: boolean;
  keepEmptyTable?: boolean;
}) {
  const entriesFor = (file: LibraryPdf) => inventory.associations.get(file.fileId) ?? [];
  const matches = inventory.candidates.filter(file => libraryFileMatches(file, entriesFor(file), filter));
  const selectedIds = new Set(selected);
  return <PanelBody gap="md">
    <CollectionSearch aria-label="Find in files" placeholder="Find in files…" value={filter} onValueChange={onFilterChange} />
    {(matches.length > 0 || keepEmptyTable) && <PanelGroupedTable>{matches.map(file => {
      const isSelected = selectedIds.has(file.fileId);
      return <LibraryFileRow key={file.fileId} file={file} associations={entriesFor(file)} selected={isSelected}
        disabled={disabled} actions={isSelected && <PanelSelectionMark />} onClick={() => onToggle(file.fileId)} />;
    })}</PanelGroupedTable>}
    {!matches.length && (pendingWhenEmpty ? <PanelTableSkeleton label="Loading library files" trailing /> :
      <CollectionEmpty announce={false}>No matching library files.</CollectionEmpty>)}
  </PanelBody>;
}

/** Selection page only; callers decide whether Save stages or commits the selected files. */
export function LibraryFilePickerPage({ onBack, onSave, onClearUnavailable, saving = false, error, issueAction, onDismissError, ...body }: ComponentProps<typeof LibraryFilePickerBody> & {
  onBack: () => void;
  onSave: (files: LibraryPdf[]) => void;
  onClearUnavailable: (ids: string[]) => void;
  saving?: boolean;
  error?: string;
  issueAction?: import("react").ReactNode;
  onDismissError?: () => void;
}) {
  const selectedIds = new Set(body.selected);
  const eligible = body.inventory.candidates.filter(file => selectedIds.has(file.fileId));
  const eligibleIds = new Set(eligible.map(file => file.fileId));
  const unavailable = body.selected.filter(id => !eligibleIds.has(id));
  const unavailableIds = new Set(unavailable);
  const unavailableNames = unavailable.length
    ? body.inventory.registered.filter(file => unavailableIds.has(file.fileId))
      .map(file => file.path.split("/").at(-1) || file.path)
    : [];
  const canSave = !saving && !body.disabled && eligible.length > 0 && unavailable.length === 0;
  return <PanelSurface>
    <PanelHeader title="Library" leading={<PanelNavButton direction="back" aria-label="Back" disabled={saving} onClick={onBack} />}
      trailing={<PanelNavButton direction="save" aria-label="Save selection" loading={saving} disabled={!canSave} onClick={() => { if (canSave) onSave(eligible); }} />} />
    {unavailable.length > 0
      ? <PanelIssue dismissible={false}
          message={unavailableNames.length === unavailable.length
            ? `Unavailable selections — ${unavailableNames.join(", ")}`
            : `${unavailable.length} selected ${unavailable.length === 1 ? "file is" : "files are"} no longer available.`}
          action={<PanelButton variant="text" disabled={saving || body.disabled} onClick={() => onClearUnavailable(unavailable)}>Clear unavailable selections</PanelButton>} />
      : error && <PanelIssue key={error} message={error} action={issueAction} dismissible={!issueAction} onDismiss={onDismissError} />}
    <LibraryFilePickerBody {...body} />
  </PanelSurface>;
}
