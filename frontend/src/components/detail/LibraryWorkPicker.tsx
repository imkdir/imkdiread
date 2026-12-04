import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { personalAPI, pdfTitleFromPath, type CatalogueFile, type CatalogueWork } from "../../services/personalCatalogue";
import { personalBookLink, personalWorkProgress } from "../../services/personalLibrary";
import { fetchWorkById } from "../../services/detailPageService";
import type { Work } from "../../types";
import { PanelBody, PanelButton, PanelGroupedTable, PanelHeader, PanelNavButton, PanelSurface, PanelTableCell, PanelTableSkeleton } from "../../ui/panel";
import { AppIcon } from "../AppIcon";
import { useAuth } from "../AuthContext";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { PersonalBookInfo } from "./PersonalBookInfo";
import { CatalogueBookInfo } from "./CatalogueBookInfo";

type Target = { id: string; title: string };

// The selected object is a PDF. Picking a Work creates an association; it
// never asks the reader to link one Work to another Work.
export function LibraryWorkPicker({ source, file, active, onBack, onOpenReader, openAssociated = false }: {
  source: CatalogueWork; file: CatalogueFile; active: boolean; onBack: () => void;
  onOpenReader?: () => void; openAssociated?: boolean;
}) {
  const { library, snapshot } = usePersonalLibrary();
  const { user } = useAuth();
  const navigate = useNavigate();
  const token = useRef(localStorage.getItem("token"));
  const [filter, setFilter] = useState(() => pdfTitleFromPath(file.path).replace(/[-_]+/g, " "));
  const [searchRevision, setSearchRevision] = useState(0);
  const [matches, setMatches] = useState<Target[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<CatalogueWork | undefined>(() => openAssociated && source.catalogueWorkId ? source : undefined);
  const [adminWork, setAdminWork] = useState<Work>();
  const associated = snapshot.catalogue.filter(entry => entry.catalogueWorkId && entry.files.some(value => value.fileId === file.fileId));
  const actual = selected && (snapshot.catalogue.find(entry => entry.id === selected.id) ?? selected);
  const currentFile = actual?.files.find(entry => entry.fileId === file.fileId);
  const canonicalId = actual?.catalogueWorkId;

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
    if (!canonicalId || user?.role !== "admin") return;
    const controller = new AbortController();
    setAdminWork(undefined);
    void fetchWorkById(canonicalId, controller.signal).then(result => {
      if (!controller.signal.aborted && result) setAdminWork(result);
      else if (!controller.signal.aborted) setError("Work not found.");
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t load Work Info."); });
    return () => controller.abort();
  }, [canonicalId, user?.role]);

  async function choose(target: Target) {
    if (saving) return;
    setSaving(true); setError("");
    try {
      if (token.current !== localStorage.getItem("token")) throw new Error("Account changed. Reopen Library.");
      const already = associated.find(entry => entry.catalogueWorkId === target.id);
      const result = already ?? (await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/logical-works/${encodeURIComponent(target.id)}/files`, {
        method: "POST", body: JSON.stringify({ fileIds: [file.fileId], source: { id: source.id, revision: source.revision } }),
      })).catalogueWork;
      if (token.current !== localStorage.getItem("token")) return;
      library.updateCatalogue([result]); setSelected(result); window.dispatchEvent(new Event("plato-catalogue-changed"));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t attach this PDF."); }
    finally { setSaving(false); }
  }
  function openReader() {
    if (!actual || !currentFile) return;
    onOpenReader?.();
    navigate(personalBookLink(actual.id, currentFile));
  }
  if (creating) {
    const seed: CatalogueWork = { ...source, catalogueWorkId: undefined, hostedFiles: undefined, hostedFileUrls: undefined,
      title: filter.trim() || pdfTitleFromPath(file.path), authors: [], authorIds: [], tags: [], description: "", coverUrl: undefined, coverPdfPage: undefined, reference: undefined, files: [file] };
    return <PersonalBookInfo key={`create:${file.fileId}`} work={seed} file={file} active={active} pdf={{ failed: false }} createLogicalWork
      onBack={() => setCreating(false)} onSaved={saved => { if (saved) { setCreating(false); setSelected(saved); } }} />;
  }
  if (actual) {
    // Use the existing admin editor when the account has global metadata/file
    // privileges. Other readers edit only their private file associations.
    if (user?.role === "admin" && adminWork?.id === canonicalId) return <CatalogueBookInfo key={canonicalId} work={adminWork} active={active} onBack={onBack} onOpenReader={currentFile ? openReader : undefined} onSaved={async () => { const result = canonicalId && await fetchWorkById(canonicalId); if (result) setAdminWork(result); }} />;
    if (user?.role === "admin" && !error) return <PanelSurface><PanelHeader title="Book Info" leading={<PanelNavButton direction="back" aria-label="Back" onClick={onBack} />} /><PanelBody><PanelTableSkeleton label="Loading Work Info" trailing /></PanelBody></PanelSurface>;
    return <PersonalBookInfo key={actual.id} work={actual} file={currentFile} active={active} pdf={{ failed: false }} onBack={onBack} onOpenReader={currentFile ? openReader : undefined} onSaved={() => {}} />;
  }
  const known = new Set(associated.map(entry => entry.catalogueWorkId));
  return <PanelSurface>
    <PanelHeader title="Choose Work" leading={<PanelNavButton direction="back" aria-label="Back to Library" disabled={saving} onClick={onBack} />} />
    <PanelBody gap="md">
      <input type="search" className="reader-panel-search" aria-label="Filter Works" placeholder="Filter Works…" value={filter} disabled={saving} onChange={event => setFilter(event.currentTarget.value)} />
      {error && <p role="alert">{error} <PanelButton variant="text" size="sm" onClick={() => setSearchRevision(value => value + 1)}>Retry</PanelButton></p>}
      {!!associated.length && <PanelGroupedTable>{associated.map(entry => <PanelTableCell key={entry.id} icon="book-closed" iconSize={20} title={entry.title} subtitle="Associated with this file" actions={<AppIcon name="chevron-forward" size={16} />} disabled={saving} onClick={() => void choose({ id: entry.catalogueWorkId!, title: entry.title })} />)}</PanelGroupedTable>}
      {loading ? <PanelTableSkeleton label="Finding Works" leadingIconSize={20} trailing /> : <PanelGroupedTable>
        {matches.filter(entry => !known.has(entry.id)).map(entry => <PanelTableCell key={entry.id} icon="book-closed" iconSize={20} title={entry.title} actions={<AppIcon name="chevron-forward" size={16} />} disabled={saving} onClick={() => void choose(entry)} />)}
        {!error && <PanelTableCell icon="plus" iconSize={20} title="Add Book Info" disabled={saving} onClick={() => setCreating(true)} />}
      </PanelGroupedTable>}
      {snapshot.catalogue.filter(entry => !entry.catalogueWorkId && entry.files.some(value => value.fileId === file.fileId) &&
        (entry.provenance !== "discovered" || entry.hasLegacyRecords || personalWorkProgress(entry, snapshot) || library.localQuotes(entry.id).length)).map(entry => {
        const legacyFile = entry.files.find(value => value.fileId === file.fileId)!;
        return <PanelButton key={entry.id} variant="text" size="sm" disabled={saving} onClick={() => { onOpenReader?.(); navigate(personalBookLink(entry.id, legacyFile)); }}>Open prior local records</PanelButton>;
      })}
    </PanelBody>
  </PanelSurface>;
}
