import type { LibraryPdf } from "../../domain/catalogue";
import type { libraryFilePickerInventory } from "./libraryFilePickerInventory";
import { CollectionEmpty, CollectionSearch } from "../../ui/collection";
import { PanelBody, PanelGroupedTable, PanelTableSkeleton } from "../../ui/panel";
import { AppIcon } from "../AppIcon";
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
        disabled={disabled} actions={isSelected && <AppIcon name="check" size={18} />} onClick={() => onToggle(file.fileId)} />;
    })}</PanelGroupedTable>}
    {!matches.length && (pendingWhenEmpty ? <PanelTableSkeleton label="Loading library files" trailing /> :
      <CollectionEmpty announce={false}>No matching library files.</CollectionEmpty>)}
  </PanelBody>;
}
