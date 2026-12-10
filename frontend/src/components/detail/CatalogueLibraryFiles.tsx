import { toggleCollectionSelection } from "../../ui/collection/selection";
import type { LibraryPdf } from "../../domain/catalogue";
import { useState } from "react";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { LibraryFilePickerPage } from "./LibraryFilePickerBody";
import { libraryFilePickerInventory } from "./libraryFilePickerInventory";

// Pure selection page: only the owning Work editor can persist associations.
export function CatalogueLibraryFiles({ excluded, onBack, onStage }: { excluded: ReadonlySet<string>; onBack: () => void; onStage: (files: LibraryPdf[]) => void }) {
  const { snapshot } = usePersonalLibrary();
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const inventory = libraryFilePickerInventory(snapshot, excluded);
  return <LibraryFilePickerPage inventory={inventory} filter={filter} onFilterChange={setFilter} selected={selected}
    onToggle={id => setSelected(current => toggleCollectionSelection(current, id))}
    pendingWhenEmpty={!snapshot.catalogueReady} onBack={onBack}
    onClearUnavailable={ids => setSelected(current => current.filter(id => !ids.includes(id)))}
    onSave={onStage} />;
}
