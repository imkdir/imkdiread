import { usePresentationQuery } from "../../hooks/usePresentationQuery";
import { queryRevision } from "../../application/queryInvalidation";
import { useAuth } from "../AuthContext";
import type { CatalogueWork } from "../../application/catalogueRecords";
import { pdfTitleFromPath, type LibraryPdf } from "../../domain/catalogue";
import { catalogueAssociationIndex } from "../../application/catalogueProjection";
import { associatedEditorMembership, associatedMemberships } from "../../domain/fileAssociations";
import { resolveAssociation } from "../../../../shared/fileAssociation.mjs";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { personalAPI } from "../../services/personalCatalogue";
import { personalBookLink, hasPriorFileRecords } from "../../services/personalLibrary";
import { fetchWorkById } from "../../services/detailPageService";
import type { Work } from "../../types";
import { PanelBody, PanelButton, PanelGroupedTable, PanelHeader, PanelIssue, PanelNavButton, PanelSurface, PanelTableCell, PanelTableSkeleton } from "../../ui/panel";
import { CollectionSearch } from "../../ui/collection";
import { LibraryFileRow } from "../LibraryFileRow";
import { AppIcon } from "../../ui/icon/AppIcon";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { WorkInfoEditor } from "./WorkInfoEditor";

type Target = { id: string; title: string };

// Selection prepares a Work draft; only the Work editor Save creates an association.
export function LibraryWorkPicker({ source, file, active, onBack, onOpenReader, openAssociated = false }: {
  source?: CatalogueWork; file: LibraryPdf; active: boolean; onBack: () => void;
  onOpenReader?: () => void; openAssociated?: boolean;
}) {
  const { scope } = useAuth();
  const { library, snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const [filter, setFilter] = useState(() => pdfTitleFromPath(file.path).replace(/[-_]+/g, " "));
  const [searchRevision, setSearchRevision] = useState(0);
  const [creating, setCreating] = useState<Work>();
  const [selection, setSelection] = useState<{ target: Target; direct: boolean }>();
  const associations = catalogueAssociationIndex(snapshot.catalogue).logicalByFileId.get(file.fileId) ?? [];
  const associated = associatedMemberships(associations);
  const currentWork = associatedEditorMembership(associated, source?.id);
  const automaticId = openAssociated && snapshot.catalogueReady ? currentWork?.catalogueWorkId : undefined;
  const automaticTitle = currentWork?.title ?? "";
  const automatic = useMemo(() => automaticId ? { target: { id: automaticId, title: automaticTitle }, direct: true } : undefined, [automaticId, automaticTitle]);
  const route = selection ?? automatic;
  const selected = route?.target;
  const canonicalId = selected?.id;
  const discoverySource = source?.provenance === "discovered" && !source.catalogueWorkId && source.files.length === 1 && source.files[0].fileId === file.fileId ? {id: source.id, revision: source.revision} : undefined;
  const fromReader = route?.direct === true;
  const backToPicker = () => { setSelection(undefined); };

  // Freeze the initial editor destination once resolved; a later catalogue
  // refresh must not switch an editor containing an unsaved draft.
  useEffect(() => {
    if (!selection && automatic) setSelection(automatic);
  }, [selection, automatic]);

  const dependency = queryRevision(scope, "workSearch");
  const catalogueRevision = useSyncExternalStore(dependency.subscribe, dependency.getSnapshot);
  const list = usePresentationQuery(scope, JSON.stringify(["logical-works", filter, catalogueRevision]),
    active && !creating && !canonicalId && (!openAssociated || snapshot.catalogueReady === true),
    signal => personalAPI<{ works: Target[] }>(`/api/personal-catalogue/logical-works?q=${encodeURIComponent(filter)}`, { signal }),
    searchRevision, 180);
  // The selected Work seeds an authored draft. Do not attach catalogue
  // invalidations to that seed; editor reconciliation owns subsequent edits.
  const detail = usePresentationQuery(scope, JSON.stringify(["editor-seed", canonicalId]),
    active && Boolean(canonicalId), async signal => {
      const result = await fetchWorkById(canonicalId!, signal);
      if (!result) throw new Error("Work not found.");
      return result;
    }, searchRevision, 0, true);
  const publicWork = detail.data;
  const matches = list.data?.works ?? [];
  const loading = list.loading;
  const cause = canonicalId ? detail.error : list.error;
  const error = cause === undefined ? "" : cause instanceof Error ? cause.message : canonicalId ? "Couldn’t load Work Info." : "Couldn’t find Works.";
  function choose(target: Target) { setSelection({ target, direct: false }); }
  function openReader() {
    const actual = library.getSnapshot().catalogue.find(entry => entry.catalogueWorkId === canonicalId);
    const matches = actual?.files.filter(entry => entry.fileId === file.fileId) ?? [];
    const requested = "associationId" in file && typeof file.associationId === "string" ? file.associationId : undefined;
    // A legacy membership may supply a different ID for the same physical file.
    // In that case only a unique association in the selected Work is safe.
    const exact = matches.find(entry => entry.associationId === requested);
    const resolved = resolveAssociation(matches, exact?.associationId, entry => entry.associationId);
    const currentFile = resolved.kind === "resolved" ? resolved.association : undefined;
    if (!actual || !currentFile) return;
    onOpenReader?.(); navigate(personalBookLink(actual.id, currentFile));
  }
  if (openAssociated && !snapshot.catalogueReady && !selected) return <PanelSurface>
    <PanelHeader title="Work Info" leading={<PanelNavButton direction="back" aria-label="Back" onClick={onBack} />} />
    {snapshot.catalogueError && <PanelIssue message={snapshot.catalogueError} action={<PanelButton variant="text" onClick={() => void library.loadCatalogue()}>Retry</PanelButton>} />}
    <PanelBody>{!snapshot.catalogueError && <PanelTableSkeleton label="Loading Work Info" trailing />}</PanelBody>
  </PanelSurface>;
  if (creating) return <WorkInfoEditor key={creating.id} work={creating} newWork createFromLibrary active={active}
    initialLibraryFile={file} discoverySource={discoverySource} onBack={() => setCreating(undefined)}
    onSaved={onBack} />;
  if (selected) {
    const back = fromReader ? onBack : backToPicker;
    const readerMatches = associations.filter(entry => entry.source.catalogueWorkId === selected.id);
    const canOpenReader = readerMatches.length === 1 || readerMatches.some(entry => entry.file.associationId === ("associationId" in file ? file.associationId : undefined));
    if (publicWork?.id === selected.id && snapshot.catalogueReady) return <WorkInfoEditor key={selected.id} work={publicWork} active={active}
      initialLibraryFile={file} discoverySource={discoverySource} onBack={back}
      onOpenReader={fromReader && canOpenReader ? openReader : undefined} onSaved={onBack} />;
    return <PanelSurface><PanelHeader title="Work Info" leading={<PanelNavButton direction="back" aria-label="Back" onClick={back} />} />
      {(error || snapshot.catalogueError) && <PanelIssue message={error || snapshot.catalogueError || ""} action={<PanelButton variant="text" onClick={() => { if (snapshot.catalogueError) void library.loadCatalogue(); if (error) setSearchRevision(value => value + 1); }}>Retry</PanelButton>} />}
      <PanelBody>{!error && !snapshot.catalogueError && <PanelTableSkeleton label="Loading Work Info" trailing />}</PanelBody></PanelSurface>;
  }
  const known = new Set(associated.map(entry => entry.catalogueWorkId));
  return <PanelSurface>
    <PanelHeader title="Choose Work" leading={<PanelNavButton direction="back" aria-label="Back to Library" onClick={onBack} />} />
    {error && <PanelIssue key={error} message={error} action={<PanelButton variant="text" size="sm" onClick={() => setSearchRevision(value => value + 1)}>Retry</PanelButton>} />}
    <PanelBody gap="md">
      <CollectionSearch aria-label="Find in works" placeholder="Find in works…" value={filter} onValueChange={setFilter} />
      <PanelGroupedTable><LibraryFileRow file={file} associations={associations} physical /></PanelGroupedTable>

      {!!associated.length && <PanelGroupedTable>{associated.map(entry => <PanelTableCell key={entry.id} icon="book-closed" iconSize={20} title={entry.title} subtitle="Associated with this file" actions={<AppIcon name="chevron-forward" size={16} />} onClick={() => void choose({ id: entry.catalogueWorkId!, title: entry.title })} />)}</PanelGroupedTable>}
      {loading ? <PanelTableSkeleton label="Finding Works" leadingIconSize={20} trailing /> : <PanelGroupedTable>
        {matches.filter(entry => !known.has(entry.id)).map(entry => <PanelTableCell key={entry.id} icon="book-closed" iconSize={20} title={entry.title} actions={<AppIcon name="chevron-forward" size={16} />} onClick={() => void choose(entry)} />)}
        {!error && <PanelTableCell icon="plus" iconSize={20} title="Add Work Info" onClick={() => setCreating({ id: `book-${crypto.randomUUID()}`, title: filter.trim() || pdfTitleFromPath(file.path), authors: [], tags: [], page_count: 0, files: {} })} />}
      </PanelGroupedTable>}
      {(catalogueAssociationIndex(snapshot.catalogue).byFileId.get(file.fileId) ?? []).filter(({ source, file }) => hasPriorFileRecords(source, file, snapshot)).map(({ source: entry, file: legacyFile }) =>
        <PanelButton key={`${entry.id}:${legacyFile.associationId}`} variant="text" size="sm" onClick={() => { onOpenReader?.(); navigate(personalBookLink(entry.id, legacyFile)); }}>Open prior local records</PanelButton>)}
    </PanelBody>
  </PanelSurface>;
}
