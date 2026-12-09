import { catalogueAssociationIndex } from "../../application/catalogueProjection";
import { useState } from "react";
import type { LibraryPdf } from "../../services/personalCatalogue";
import { itemKey } from "../../services/personalLibrary";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { LibraryFileRow, libraryFileMatches } from "../LibraryFileRow";
import { AppIcon } from "../AppIcon";
import { PanelBody, PanelGroupedTable, PanelHeader, PanelNavButton, PanelSurface, PanelTableSkeleton } from "../../ui/panel";

// Pure selection page: only the owning Work editor can persist associations.
export function CatalogueLibraryFiles({ excluded, onBack, onStage }: { excluded: ReadonlySet<string>; onBack: () => void; onStage: (files: LibraryPdf[]) => void }) {
  const { snapshot } = usePersonalLibrary();
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const available = new Set(snapshot.items.filter(item => item.media === "pdf").map(item => itemKey(item.sourceId, item.path)));
  const candidates = snapshot.pdfFiles.filter(file => !excluded.has(file.fileId) && available.has(itemKey(file.sourceId, file.path))).sort((a,b) => a.path.localeCompare(b.path));
  const associations = catalogueAssociationIndex(snapshot.catalogue).logicalByFileId;
  const entriesFor = (file: LibraryPdf) => associations.get(file.fileId) ?? [];
  const matches = candidates.filter(file => libraryFileMatches(file, entriesFor(file), filter));
  return <PanelSurface><PanelHeader title="Library" leading={<PanelNavButton direction="back" aria-label="Back" onClick={onBack} />}
    trailing={<PanelNavButton direction="save" aria-label="Save selection" disabled={!selected.length} onClick={() => onStage(candidates.filter(file => selected.includes(file.fileId)))} />} />
    <PanelBody gap="md"><input type="search" className="reader-panel-search" aria-label="Find in files" placeholder="Find in files…" value={filter} onChange={event => setFilter(event.currentTarget.value)} />
    {matches.length ? <PanelGroupedTable>{matches.map(file => <LibraryFileRow key={file.fileId} file={file} associations={entriesFor(file)}
      selected={selected.includes(file.fileId)} actions={selected.includes(file.fileId) && <AppIcon name="check" size={18} />}
      onClick={() => setSelected(current => current.includes(file.fileId) ? current.filter(id => id !== file.fileId) : [...current, file.fileId])} />)}</PanelGroupedTable> : snapshot.catalogueReady ? <p className="plato-page-empty">No matching library files.</p> : <PanelTableSkeleton label="Loading library files" trailing />}
    </PanelBody></PanelSurface>;
}
