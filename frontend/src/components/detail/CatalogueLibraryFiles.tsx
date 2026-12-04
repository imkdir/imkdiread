import { useRef, useState } from "react";
import type { Work } from "../../types";
import { personalAPI, type CatalogueWork, type CatalogueFile } from "../../services/personalCatalogue";
import { itemKey } from "../../services/personalLibrary";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { AppIcon } from "../AppIcon";
import { PanelBody, PanelButton, PanelFormField, PanelGroupedTable, PanelHeader, PanelNavButton, PanelSurface, PanelTableCell } from "../../ui/panel";
import { PanelTableSkeleton } from "../../ui/panel/PanelSkeleton";
import { PersonalBookInfo } from "./PersonalBookInfo";

// Catalogue metadata is public; this picker only manipulates the signed-in account's file links.
export function CatalogueLibraryFiles({ work, active, onBack, initialFileInfo, openPicker = false, stagedIds, onStage }: { work: Work; active: boolean; onBack: () => void; initialFileInfo?: CatalogueFile; openPicker?: boolean; stagedIds?: string[]; onStage?: (ids: string[]) => void }) {
  const { library, snapshot } = usePersonalLibrary();
  const linked = snapshot.catalogue.find(entry => entry.catalogueWorkId === work.id);
  const [picking, setPicking] = useState(openPicker);
  const [selected, setSelected] = useState<string[]>(stagedIds ?? []);
  const [filter, setFilter] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const accountToken = useRef(localStorage.getItem("token"));
  const available = new Set(snapshot.items.filter(item => item.media === "pdf").map(item => itemKey(item.sourceId, item.path)));
  const attachedIds = new Set(linked?.files.map(file => file.fileId));
  const candidates = [...new Map(snapshot.catalogue.flatMap(entry => entry.files).filter(file => !attachedIds.has(file.fileId) && available.has(itemKey(file.sourceId, file.path))).map(file => [file.fileId, file])).values()]
    .filter(file => file.path.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())).sort((a,b) => a.path.localeCompare(b.path));
  async function attach() {
    if (saving || (!selected.length && !onStage)) return;
    if (onStage) { onStage(selected); return; }
    setSaving(true); setError("");
    try {
      if (accountToken.current !== localStorage.getItem("token")) throw new Error("Account changed. Reopen Book Info.");
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/logical-works/${encodeURIComponent(work.id)}/files`, {
        method: "POST", body: JSON.stringify({ fileIds: selected }),
      });
      if (accountToken.current !== localStorage.getItem("token")) return;
      library.updateCatalogue([catalogueWork]);
      setPicking(false);
      setSelected([]);
      window.dispatchEvent(new Event("plato-catalogue-changed"));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t attach library files."); }
    finally { setSaving(false); }
  }
  if (linked && !picking) return <PersonalBookInfo work={linked} active={active} pdf={{ failed: false }} initialFileInfo={initialFileInfo} onBack={onBack} onSaved={onBack} />;
  if (!picking) return <PanelSurface><PanelHeader title="Book Info" leading={<PanelNavButton direction="back" aria-label="Back" onClick={onBack} />} />
    <PanelBody gap="md"><PanelFormField as="section" label="Files"><PanelGroupedTable>
      {work.file_associations?.map(file => <PanelTableCell key={file.id} layout="stack" className={`catalogue-file-row${work.files?.[file.filename] ? "" : " catalogue-file-row--unavailable"}`} title={file.filename}
        subtitle={["Hosted", file.volume_index ? `Volume ${file.volume_index}` : undefined, file.edition].filter(Boolean).join(" · ")} />)}
      <PanelTableCell className="catalogue-file-row catalogue-file-row--upload" icon={<span className="catalogue-file-action"><AppIcon name="books-vertical" size={20} /></span>} title="Choose from Library" onClick={() => setPicking(true)} />
    </PanelGroupedTable></PanelFormField><PanelFormField label="Title"><input disabled value={work.title} /></PanelFormField>
    <PanelFormField label="Authors"><p>{work.authors.join(", ")}</p></PanelFormField><PanelFormField label="Introduction"><p>{work.introduction}</p></PanelFormField></PanelBody></PanelSurface>;
  return <PanelSurface><PanelHeader title="Choose from Library" leading={<PanelNavButton direction="back" aria-label="Back" disabled={saving} onClick={() => { if (openPicker) onBack(); else setPicking(false); }} />}
    trailing={<PanelButton variant="icon" bordered icon="check" aria-label="Attach files" disabled={saving || (!selected.length && !onStage)} onClick={() => void attach()} />} />
    <PanelBody gap="md"><PanelFormField label="Filter"><input value={filter} onChange={event => setFilter(event.currentTarget.value)} /></PanelFormField>
    {error && <p role="alert">{error}</p>}
    <PanelGroupedTable>{candidates.map(file => <PanelTableCell key={file.fileId} layout="stack" title={file.path.split("/").at(-1) ?? file.path} subtitle={file.path}
      aria-pressed={selected.includes(file.fileId)} disabled={saving} actions={selected.includes(file.fileId) && <AppIcon name="check" size={18} />}
      onClick={() => setSelected(current => current.includes(file.fileId) ? current.filter(id => id !== file.fileId) : [...current, file.fileId])} />)}</PanelGroupedTable>
    {!candidates.length && (snapshot.catalogueReady ? <p className="plato-page-empty">No accessible library files.</p> : <PanelTableSkeleton label="Loading library files" trailing />)}
    </PanelBody></PanelSurface>;
}
