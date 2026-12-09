import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { personalAPI, pdfTitleFromPath, type LibraryPdf, type CatalogueWork } from "../../services/personalCatalogue";
import { itemKey, personalBookLink, personalWorkProgress } from "../../services/personalLibrary";
import { fetchWorkById } from "../../services/detailPageService";
import type { Work } from "../../types";
import { PanelBody, PanelButton, PanelGroupedTable, PanelHeader, PanelIssue, PanelNavButton, PanelSurface, PanelTableCell, PanelTableSkeleton } from "../../ui/panel";
import { LibraryFileRow, libraryAssociations } from "../LibraryFileRow";
import { AppIcon } from "../AppIcon";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { WorkInfoEditor } from "./WorkInfoEditor";

type Target = { id: string; title: string };

// Selection prepares a Work draft; only the Work editor Save creates an association.
export function LibraryWorkPicker({ source, file, active, onBack, onOpenReader, openAssociated = false }: {
  source?: CatalogueWork; file: LibraryPdf; active: boolean; onBack: () => void;
  onOpenReader?: () => void; openAssociated?: boolean;
}) {
  const { library, snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const [filter, setFilter] = useState(() => pdfTitleFromPath(file.path).replace(/[-_]+/g, " "));
  const [searchRevision, setSearchRevision] = useState(0);
  const [matches, setMatches] = useState<Target[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState<Work>();
  const [selected, setSelected] = useState<Target | undefined>(() => openAssociated && source?.catalogueWorkId ? { id: source.catalogueWorkId, title: source.title } : undefined);
  const [publicWork, setPublicWork] = useState<Work>();
  const associated = snapshot.catalogue.filter(entry => entry.catalogueWorkId && entry.files.some(value => value.fileId === file.fileId));
  const canonicalId = selected?.id;
  const discoverySource = source?.provenance === "discovered" && source.files.length === 1 && source.files[0].fileId === file.fileId ? {id: source.id, revision: source.revision} : undefined;
  const fromReader = openAssociated && Boolean(source?.catalogueWorkId);
  const backToPicker = () => { setSelected(undefined); setPublicWork(undefined); setError(""); };

  useEffect(() => {
    if (!active || creating || selected) return;
    const controller = new AbortController();
    setLoading(true); setError(""); setMatches([]);
    const timeout = window.setTimeout(() => {
      void personalAPI<{ works: Target[] }>(`/api/personal-catalogue/logical-works?q=${encodeURIComponent(filter)}`, { signal: controller.signal })
        .then(result => { if (!controller.signal.aborted) setMatches(result.works); })
        .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t find Works."); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 180);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [active, creating, selected, filter, searchRevision]);

  useEffect(() => {
    if (!canonicalId) return;
    const controller = new AbortController();
    setPublicWork(undefined); setError("");
    void fetchWorkById(canonicalId, controller.signal).then(result => {
      if (!controller.signal.aborted && result) setPublicWork(result);
      else if (!controller.signal.aborted) setError("Work not found.");
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t load Work Info."); });
    return () => controller.abort();
  }, [canonicalId]);

  function choose(target: Target) { setError(""); setSelected(target); }
  function openReader() {
    const actual = library.getSnapshot().catalogue.find(entry => entry.catalogueWorkId === canonicalId);
    const matches = actual?.files.filter(entry => entry.fileId === file.fileId) ?? [];
    const currentFile = matches.find(entry => entry.associationId === ("associationId" in file ? file.associationId : undefined)) ?? (matches.length === 1 ? matches[0] : undefined);
    if (!actual || !currentFile) return;
    onOpenReader?.(); navigate(personalBookLink(actual.id, currentFile));
  }
  if (creating) return <WorkInfoEditor key={creating.id} work={creating} newWork createFromLibrary active={active}
    initialLibraryFile={file} discoverySource={discoverySource} onBack={() => setCreating(undefined)}
    onSaved={onBack} />;
  if (selected) {
    const back = fromReader ? onBack : backToPicker;
    if (publicWork?.id === selected.id && snapshot.catalogueReady) return <WorkInfoEditor key={selected.id} work={publicWork} active={active}
      initialLibraryFile={file} discoverySource={discoverySource} onBack={back}
      onOpenReader={fromReader ? openReader : undefined} onSaved={onBack} />;
    return <PanelSurface><PanelHeader title="Work Info" leading={<PanelNavButton direction="back" aria-label="Back" onClick={back} />} /><PanelBody>{error || snapshot.catalogueError ? <p role="alert">{error || snapshot.catalogueError} {snapshot.catalogueError && <PanelButton variant="text" onClick={() => void library.loadCatalogue()}>Retry</PanelButton>}</p> : <PanelTableSkeleton label="Loading Work Info" trailing />}</PanelBody></PanelSurface>;
  }
  const known = new Set(associated.map(entry => entry.catalogueWorkId));
  return <PanelSurface>
    <PanelHeader title="Choose Work" leading={<PanelNavButton direction="back" aria-label="Back to Library" onClick={onBack} />} />
    {error && <PanelIssue key={error} message={error} action={<PanelButton variant="text" size="sm" onClick={() => setSearchRevision(value => value + 1)}>Retry</PanelButton>} />}
    <PanelBody gap="md">
      <input type="search" className="reader-panel-search" aria-label="Find in works" placeholder="Find in works…" value={filter} onChange={event => setFilter(event.currentTarget.value)} />
      <PanelGroupedTable><LibraryFileRow file={file} associations={libraryAssociations(snapshot.catalogue).get(itemKey(file.sourceId, file.path)) ?? []} physical /></PanelGroupedTable>

      {!!associated.length && <PanelGroupedTable>{associated.map(entry => <PanelTableCell key={entry.id} icon="book-closed" iconSize={20} title={entry.title} subtitle="Associated with this file" actions={<AppIcon name="chevron-forward" size={16} />} onClick={() => void choose({ id: entry.catalogueWorkId!, title: entry.title })} />)}</PanelGroupedTable>}
      {loading ? <PanelTableSkeleton label="Finding Works" leadingIconSize={20} trailing /> : <PanelGroupedTable>
        {matches.filter(entry => !known.has(entry.id)).map(entry => <PanelTableCell key={entry.id} icon="book-closed" iconSize={20} title={entry.title} actions={<AppIcon name="chevron-forward" size={16} />} onClick={() => void choose(entry)} />)}
        {!error && <PanelTableCell icon="plus" iconSize={20} title="Add Work Info" onClick={() => setCreating({ id: `book-${crypto.randomUUID()}`, title: filter.trim() || pdfTitleFromPath(file.path), authors: [], tags: [], page_count: 0, files: {} })} />}
      </PanelGroupedTable>}
      {snapshot.catalogue.filter(entry => !entry.catalogueWorkId && entry.files.some(value => value.fileId === file.fileId) &&
        (entry.provenance !== "discovered" || entry.hasLegacyRecords || personalWorkProgress(entry, snapshot) || library.localQuotes(entry.id).length)).map(entry => {
        const legacyFile = entry.files.find(value => value.fileId === file.fileId)!;
        return <PanelButton key={entry.id} variant="text" size="sm" onClick={() => { onOpenReader?.(); navigate(personalBookLink(entry.id, legacyFile)); }}>Open prior local records</PanelButton>;
      })}
    </PanelBody>
  </PanelSurface>;
}
