import { toggleCollectionSelection } from "../../ui/collection/selection";
import type { LibraryPdf } from "../../domain/catalogue";
import { useState } from "react";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { PanelHeader, PanelNavButton, PanelSurface } from "../../ui/panel";
import { LibraryFilePickerBody } from "./LibraryFilePickerBody";
import { libraryFilePickerInventory } from "./libraryFilePickerInventory";

// Pure selection page: only the owning Work editor can persist associations.
export function CatalogueLibraryFiles({ excluded, onBack, onStage }: { excluded: ReadonlySet<string>; onBack: () => void; onStage: (files: LibraryPdf[]) => void }) {
  const { snapshot } = usePersonalLibrary();
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const inventory = libraryFilePickerInventory(snapshot, excluded);
  return <PanelSurface><PanelHeader title="Library" leading={<PanelNavButton direction="back" aria-label="Back" onClick={onBack} />}
    trailing={<PanelNavButton direction="save" aria-label="Save selection" disabled={!selected.length} onClick={() => onStage(inventory.candidates.filter(file => selected.includes(file.fileId)))} />} />
    <LibraryFilePickerBody inventory={inventory} filter={filter} onFilterChange={setFilter} selected={selected}
      onToggle={id => setSelected(current => toggleCollectionSelection(current, id))}
      pendingWhenEmpty={!snapshot.catalogueReady} />
    </PanelSurface>;
}
