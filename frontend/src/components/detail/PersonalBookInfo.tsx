import { useEffect, useRef, useState, type FormEvent } from "react";
import { authorRecordToToken, resolveAuthors, type AuthorToken } from "../../services/authorsService";
import { pdfTitleFromPath, personalAPI, type CatalogueFile, type CatalogueWork, type MetadataCandidate, type MetadataLookup } from "../../services/personalCatalogue";
import {
  PanelAutoGrowTextarea,
  PanelBody,
  PanelButton,
  PanelFormField,
  PanelFooter,
  PanelFormFieldset,
  PanelHeader,
  PanelGroupedTable,
  PanelTableCell,
  PanelNavButton,
  PanelSurface,
  PanelTokenField,
} from "../../ui/panel";
import { formatTagLabel } from "../../utils/tags";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { AppIcon } from "../AppIcon";
import { AuthorsPicker } from "./AuthorsPicker";
import { BookCoverGrid, type CoverCandidate } from "./BookCoverGrid";
import { ReaderFilePreviewTile } from "./ReaderFiles";
import { FileInfoEditor, type FileDraft, type FileCoverDraft } from "./CatalogueFileDetails";
import { itemKey } from "../../services/personalLibrary";
import { useAuth } from "../AuthContext";
import { TagsPicker } from "./TagsPicker";
import "./PersonalBookInfo.css";

const googleAttribution = "https://books.google.com/googlebooks/images/poweredby.png";
const googleBookURL = (id: string) => "https://books.google.com/books?id=" + id;

function tokensFromWork(work: CatalogueWork): AuthorToken[] {
  return work.authors.map((name, index) => ({
    id: work.authorIds?.[index],
    name,
    avatarUrl: work.authorAvatars?.[name] ?? null,
    bio: work.authorBios?.[name] ?? null,
  }));
}

const makeDraft = (work: CatalogueWork, path: string) => ({
  revision: work.revision,
  title: work.title || pdfTitleFromPath(path),
  authors: tokensFromWork(work),
  tags: work.tags,
  description: work.description, reference: work.reference,
});
type Draft = ReturnType<typeof makeDraft>;
type EditableField = "title" | "authors" | "tags" | "description";

function matchWork(current: Draft, match: MetadataCandidate, touched: ReadonlySet<EditableField>) {
  const { work, reference } = match;
  const matchedTokens: AuthorToken[] = (match.authorRefs?.length
    ? match.authorRefs.map((ref) => ({ name: ref.name }))
    : work.authors.map((name) => ({ name })));
  return {
    ...current,
    title: touched.has("title") ? current.title : work.title || current.title,
    authors: touched.has("authors") ? current.authors : matchedTokens.length ? matchedTokens : current.authors,
    tags: touched.has("tags") ? current.tags : work.tags.length ? work.tags : current.tags,
    description: touched.has("description") ? current.description : work.description || current.description,
    reference,
  };
}

export function PersonalBookInfo({ work, active, file, pdf, onBack, onSaved, initialFileInfo, createLogicalWork = false, onOpenReader }: {
  work: CatalogueWork;
  active: boolean;
  file?: CatalogueFile;
  pdf: { pageCount?: number; failed: boolean };
  initialFileInfo?: CatalogueFile;
  onBack?: () => void;
  onSaved: (saved?: CatalogueWork) => void;
  createLogicalWork?: boolean;
  onOpenReader?: () => void;
}) {
  const { library, snapshot } = usePersonalLibrary();
  const path = file?.path ?? "";
  const [draft, setDraft] = useState(() => makeDraft(work, path));
  const [chosen, setChosen] = useState<CoverCandidate>();
  const [edited, setEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [openLibraryCovers, setOpenLibraryCovers] = useState<CoverCandidate[]>([]);
  const [openLibraryTags, setOpenLibraryTags] = useState<string[]>([]);
  const [googleMatches, setGoogleMatches] = useState<MetadataCandidate[]>([]);
  const [lookup, setLookup] = useState<{ title: string; author: string; isbn?: string }>();
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [lookupStatus, setLookupStatus] = useState("");
  const [activePicker, setActivePicker] = useState<"authors" | "tags" | null>(null);
  const touched = useRef(new Set<EditableField>());
  const resolvedWorkRef = useRef<string | null>(null);
  const { user } = useAuth();
  const [creationId] = useState(() => `book-${crypto.randomUUID()}`);
  const creationSource = useRef({ id: work.id, revision: work.revision });
  const [created, setCreated] = useState<CatalogueWork>();
  const [stagedFiles, setStagedFiles] = useState<CatalogueFile[]>(() => createLogicalWork && file ? [file] : []);
  const [pendingUploads, setPendingUploads] = useState<File[]>([]);
  const uploadInput = useRef<HTMLInputElement>(null);
  const displayedFiles = createLogicalWork ? stagedFiles : work.files;
  const editingLocked = saving || Boolean(created);
  const [fileEditor, setFileEditor] = useState<{ file: CatalogueFile; revision: number; draft: FileDraft; cover?: FileCoverDraft; dirty: boolean }>(() => initialFileInfo ? { file: initialFileInfo, revision: work.revision, dirty: false, draft: {
    edition: initialFileInfo.editionLabel ?? "", volumeIndex: initialFileInfo.volumeIndex == null ? "" : String(initialFileInfo.volumeIndex),
    firstPage: String(initialFileInfo.pageRange.start), pageCount: initialFileInfo.pageRange.end == null ? "0" : String(initialFileInfo.pageRange.end - initialFileInfo.pageRange.start + 1),
  } } : undefined);
  const [armedRemoval, setArmedRemoval] = useState<string>();
  const [picker, setPicker] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const pickerRevision = useRef(0);
  const token = useRef(localStorage.getItem("token"));
  function requireAccount() { if (token.current !== localStorage.getItem("token")) throw new Error("Account changed. Reopen Book Info."); }
  function openFileInfo(entry: CatalogueFile) {
    setError("");
    if (edited && draft.revision !== work.revision) { setError("Work changed. Reload latest before editing File Info."); return; }
    setFileEditor({ file: entry, revision: work.revision, dirty: false, draft: {
      edition: entry.editionLabel ?? "", volumeIndex: entry.volumeIndex == null ? "" : String(entry.volumeIndex),
      firstPage: String(entry.pageRange.start), pageCount: entry.pageRange.end == null ? "0" : String(entry.pageRange.end - entry.pageRange.start + 1),
    } });
  }
  function openPicker() {
    setError("");
    if (edited && draft.revision !== work.revision) { setError("Work changed. Reload latest before adding files."); return; }
    setFilter(""); setSelectedFiles([]); pickerRevision.current = work.revision; setPicker(true);
  }
  async function attachFiles() {
    if (saving || !selectedFiles.length) return;
    if (createLogicalWork) {
      const byId = new Map(snapshot.catalogue.flatMap(entry => entry.files).map(entry => [entry.fileId, entry]));
      setStagedFiles(current => [...current, ...selectedFiles.filter(id => !current.some(entry => entry.fileId === id)).flatMap(id => byId.get(id) ? [byId.get(id)!] : [])]);
      setPicker(false); return;
    }
    setSaving(true); setError("");
    try {
      requireAccount();
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/works/${work.id}/files`, {
        method: "POST", body: JSON.stringify({ revision: pickerRevision.current, fileIds: selectedFiles }),
      });
      requireAccount(); library.updateCatalogue([catalogueWork]); setPicker(false);
      setDraft(current => ({ ...current, revision: catalogueWork.revision }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t add files."); }
    finally { setSaving(false); }
  }
  async function removeFile(entry: CatalogueFile) {
    if (saving || created) return;
    if (createLogicalWork) {
      setArmedRemoval(undefined);
      setStagedFiles(current => current.filter(value => value.fileId !== entry.fileId));
      return;
    }
    setArmedRemoval(undefined); setError("");
    if (edited && draft.revision !== work.revision) { setError("Work changed. Reopen Book Info before removing a file."); return; }
    // Local quotes must be imported first; their source cannot be validated after detach.
    if (snapshot.preferences.reading[`@${work.id}/${entry.associationId}`]?.quotes?.length ||
        snapshot.preferences.reading[itemKey(entry.sourceId, entry.path)]?.quotes?.length) {
      setError("Import the local quotes before removing this file association."); return;
    }
    setSaving(true);
    try {
      requireAccount();
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/works/${work.id}/files/${entry.associationId}`, {
        method: "DELETE", body: JSON.stringify({ revision: work.revision }),
      });
      requireAccount(); library.updateCatalogue([catalogueWork]);
      setDraft(current => ({ ...current, revision: catalogueWork.revision }));
      setChosen(current => current?.pdfPage?.sourceId === entry.sourceId && current.pdfPage.path === entry.path ? undefined : current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t remove file association."); }
    finally { setSaving(false); }
  }
  async function saveFileInfo() {
    if (!fileEditor || saving) return;
    const { draft, file: entry, revision, cover } = fileEditor;
    const firstPage = Number(draft.firstPage), count = Number(draft.pageCount), volumeIndex = draft.volumeIndex === "" ? null : Number(draft.volumeIndex);
    const endPage = count ? firstPage + count - 1 : null;
    if (!Number.isSafeInteger(firstPage) || firstPage < 1 || !Number.isSafeInteger(count) || count < 0 ||
        (endPage !== null && !Number.isSafeInteger(endPage)) || (volumeIndex !== null && (!Number.isSafeInteger(volumeIndex) || volumeIndex < 1))) {
      setError("Check Page one, Page count and Volume."); return;
    }
    setSaving(true); setError("");
    try {
      requireAccount();
      const metadata = JSON.stringify({ revision, firstPage, endPage, volumeIndex, editionLabel: draft.edition, clearCover: cover === null, coverPage: cover?.page });
      let body: string | FormData = metadata;
      if (cover) { const form = new FormData(); form.append("metadata", metadata); form.append("file", cover.image); body = form; }
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/works/${work.id}/files/${entry.associationId}`, { method: "PUT", body });
      requireAccount(); library.updateCatalogue([catalogueWork]); setDraft(current => ({ ...current, revision: catalogueWork.revision })); setFileEditor(undefined);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t save File Info."); }
    finally { setSaving(false); }
  }

  const selectedPdf = chosen ? chosen.pdfPage : createLogicalWork ? undefined : work.coverPdfPage;
  const currentCover = !createLogicalWork && work.coverUrl ? { id: work.coverUrl, source: work.coverUrl, label: "Current cover" } : undefined;
  const coverFiles = file && displayedFiles.some(entry => entry.associationId === file.associationId) ? [file, ...displayedFiles.filter(entry => entry.associationId !== file.associationId)] : displayedFiles;
  const selectedInWindow = selectedPdf &&
    coverFiles.some((entry) => entry.sourceId === selectedPdf.sourceId && entry.path === selectedPdf.path && selectedPdf.page >= entry.pageRange.start && selectedPdf.page < entry.pageRange.start + 20 && (entry.pageRange.end === null || selectedPdf.page <= entry.pageRange.end)) &&
    snapshot.items.some((item) => item.sourceId === selectedPdf.sourceId && item.path === selectedPdf.path);
  const selected = selectedInWindow ? undefined : chosen ?? currentCover;
  function pdfCoverTile(entry: CatalogueFile) {
    const id = entry.associationId;
    const preview = snapshot.items.find(item => item.sourceId === entry.sourceId && item.path === entry.path);
    const selectedPage = selectedPdf?.sourceId === entry.sourceId && selectedPdf.path === entry.path && selectedPdf.page >= entry.pageRange.start && selectedPdf.page < entry.pageRange.start + 20 && (entry.pageRange.end === null || selectedPdf.page <= entry.pageRange.end) ? selectedPdf.page : undefined;
    return <ReaderFilePreviewTile key={id} file={{ id, name: entry.path.split("/").at(-1) ?? entry.path, preview, unavailable: !preview }}
      library={library} active={active} disabled={editingLocked} selected={selectedPage !== undefined} selectedPage={selectedPage} startPage={entry.pageRange.start} pageLimit={entry.pageRange.end === null ? 20 : Math.min(20, entry.pageRange.end - entry.pageRange.start + 1)} showName={false} deferFallback
      onSelectPage={(page, image) => { setChosen({ id: `pdf:${id}:${page}`, source: image, label: `PDF page ${page}`, pdfPage: { sourceId: entry.sourceId, path: entry.path, page } }); setEdited(true); setError(""); }} />;
  }
  const hasChanges = createLogicalWork ? displayedFiles.length > 0 : edited;

  if ((draft.revision !== work.revision || (work.catalogueWorkId && draft.title !== work.title)) && !edited && !saving) setDraft(makeDraft(work, path));

  useEffect(() => {
    if (!active || !lookup) return;
    const controller = new AbortController();
    async function search({ title, author, isbn }: NonNullable<typeof lookup>) {
      try {
        const query = new URLSearchParams({ title, author });
        if (isbn) query.set("isbn", isbn);
        const result = await personalAPI<MetadataLookup>("/api/personal-catalogue/lookup?" + query, {
          signal: controller.signal, timeoutMs: 28_000,
        });
        if (controller.signal.aborted) return;
        const openMatches = result.matches.filter(({ reference }) => reference.provider !== "google-books");
        const covers = openMatches.flatMap((match): CoverCandidate[] => {
          const { work, coverUrl, coverUrls, reference } = match;
          const urls = (coverUrls?.length ? coverUrls : [coverUrl]).filter(Boolean);
          const provider = reference.provider === "catalogue" ? "Catalogue" : "Open Library";
          if (!urls.length && reference.provider === "catalogue") {
            // Keep coverless Catalogue entries matchable without replacing the current cover.
            return [{ id: `catalogue:${reference.id}:metadata`, source: "", label: `${provider} · ${work.title}`, match }];
          }
          return urls.map((url, index) => ({
            id: url, source: url, label: `${provider} · ${work.title}${index ? ` (${index + 1})` : ""}`, match,
          }));
        });
        const discoveredTags = [...new Set(openMatches.flatMap((match) => match.work.tags).filter(Boolean))];
        const google = result.matches.filter(({ reference }) => reference.provider === "google-books");
        setOpenLibraryCovers(covers);
        setOpenLibraryTags(discoveredTags);
        setGoogleMatches(google);
        setLookupStatus(openMatches.length || google.length ? "" : result.unavailable.length
          ? "Online search unavailable." : "No matches found.");
      } catch {
        if (!controller.signal.aborted) setLookupStatus("Couldn’t search online.");
      } finally {
        if (!controller.signal.aborted) {
          setSearchingOnline(false);
          setLookup(undefined);
        }
      }
    }
    void search(lookup);
    return () => controller.abort();
  }, [active, lookup]);

  useEffect(() => {
    if (!active || resolvedWorkRef.current === work.id) return;
    resolvedWorkRef.current = work.id;
    const initialTitle = work.title || pdfTitleFromPath(path);
    if (!work.authors.length && !initialTitle && !file?.edition.isbn) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const resolved = await resolveAuthors(
          work.authors.length
            ? { authors: work.authors.map((name) => ({ name })) }
            : { title: initialTitle, isbn: file?.edition.isbn },
          controller.signal,
        );
        if (controller.signal.aborted || !resolved.length || touched.current.has("authors")) return;
        setDraft((current) => ({ ...current, authors: resolved.map(authorRecordToToken) }));
        if (!work.authors.length) setEdited(true);
      } catch {
        /* Keep existing author list when offline or unavailable. */
      }
    })();
    return () => controller.abort();
  }, [active, work, path, file?.edition.isbn]);

  function edit(field: EditableField, value: string) {
    touched.current.add(field);
    setDraft((current) => ({ ...current, [field]: value }));
    setEdited(true);
  }

  function updateAuthors(next: AuthorToken[]) {
    touched.current.add("authors");
    setDraft((current) => ({ ...current, authors: next }));
    setEdited(true);
  }

  function toggleAuthor(token: AuthorToken) {
    const exists = draft.authors.some(
      (entry) =>
        (token.id !== undefined && entry.id === token.id) ||
        entry.name.trim().toLowerCase() === token.name.trim().toLowerCase(),
    );
    const next = exists
      ? draft.authors.filter(
          (entry) =>
            !(
              (token.id !== undefined && entry.id === token.id) ||
              entry.name.trim().toLowerCase() === token.name.trim().toLowerCase()
            ),
        )
      : [...draft.authors, token];
    updateAuthors(next);
  }

  function updateTags(next: string[]) {
    touched.current.add("tags");
    setDraft((current) => ({ ...current, tags: next }));
    setEdited(true);
  }

  function toggleTag(tag: string) {
    const normalized = tag.trim().toLowerCase();
    if (!normalized) return;
    const exists = draft.tags.some((entry) => entry.trim().toLowerCase() === normalized);
    const next = exists
      ? draft.tags.filter((entry) => entry.trim().toLowerCase() !== normalized)
      : [...draft.tags, tag.trim()];
    updateTags(next);
  }

  async function resolveAndMergeCandidateAuthors(match: MetadataCandidate) {
    const refs = match.authorRefs?.length
      ? match.authorRefs
      : match.work.authors.map((name) => ({ name }));
    if (!refs.length) return;
    try {
      const resolved = await resolveAuthors({ authors: refs });
      if (resolved.length && !touched.current.has("authors")) {
        setDraft((current) => ({ ...current, authors: resolved.map(authorRecordToToken) }));
      }
    } catch {
      /* Keep match author names even if Open Library author enrichment fails. */
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !draft.title.trim() || (createLogicalWork && !stagedFiles.length)) return;
    setSaving(true);
    setError("");
    try {
      requireAccount();
      if (createLogicalWork) {
        let result = created;
        if (!result) {
          const cover = chosen?.source;
          const image = cover instanceof File ? cover : undefined;
          const input = { id: creationId, fileIds: stagedFiles.map(entry => entry.fileId), source: creationSource.current, work: {
            title: draft.title, authors: draft.authors.map(author => author.name), tags: draft.tags, description: draft.description,
            coverUrl: typeof cover === "string" ? cover : undefined,
          } };
          let body: string | FormData = JSON.stringify(input);
          if (image) { const form = new FormData(); form.append("metadata", body); form.append("file", image); body = form; }
          result = (await personalAPI<{ catalogueWork: CatalogueWork }>("/api/personal-catalogue/logical-works", { method: "POST", body, timeoutMs: 30_000 })).catalogueWork;
          requireAccount(); library.updateCatalogue([result]); setCreated(result);
          window.dispatchEvent(new Event("plato-catalogue-changed"));
        }
        for (const upload of pendingUploads) {
          requireAccount();
          const form = new FormData(); form.append("file", upload);
          await personalAPI(`/api/works/${encodeURIComponent(result.catalogueWorkId!)}/files`, { method: "POST", body: form, timeoutMs: 180_000 });
          requireAccount(); setPendingUploads(current => current.filter(value => value !== upload));
        }
        window.dispatchEvent(new Event("plato-catalogue-changed"));
        if (pendingUploads.length) void library.loadCatalogue();
        onSaved(result); return;
      }
      const cover = chosen?.source ?? work.coverUrl;
      const pdfOrigin = chosen?.pdfPage;
      const image = cover instanceof File ? cover : undefined;
      const metadata = JSON.stringify({
        revision: draft.revision,
        replaceCover: Boolean(chosen),
        coverPdfPage: pdfOrigin,
        work: {
          title: draft.title,
          authors: draft.authors.map((author) => author.name),
          authorIds: draft.authors.map((author) => author.id).filter((id): id is number => typeof id === "number"),
          tags: draft.tags.map((value) => value.trim()).filter(Boolean),
          description: draft.description,
          reference: draft.reference, coverUrl: typeof cover === "string" ? cover : undefined,
        },
      });
      let body: string | FormData = metadata;
      if (image instanceof File) {
        body = new FormData();
        body.append("metadata", metadata);
        body.append("file", image);
      }
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>("/api/personal-catalogue/works/" + work.id, {
        method: "PUT", body, timeoutMs: image instanceof File ? 30_000 : undefined,
      });
      requireAccount();
      library.updateCatalogue([catalogueWork]);
      setDraft(makeDraft(catalogueWork, path));
      touched.current.clear();
      setChosen(undefined);
      setEdited(false);
      setGoogleMatches([]);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save Book Info.");
    } finally {
      setSaving(false);
    }
  }

  if (fileEditor) {
    const entry = fileEditor.file;
    const preview = snapshot.items.find(item => item.sourceId === entry.sourceId && item.path === entry.path);
    const cover = fileEditor.cover;
    return <FileInfoEditor filename={entry.path.split("/").at(-1) ?? entry.path} draft={fileEditor.draft} active={active}
      preview={preview} library={library} saving={saving} dirty={fileEditor.dirty} error={error}
      currentFileCover={cover === undefined ? entry.coverUrl ? { source: entry.coverUrl, page: entry.coverPdfPage } : undefined : cover ? { source: cover.image, page: cover.page } : undefined}
      onBack={() => { setFileEditor(undefined); setError(""); }} onSave={() => void saveFileInfo()}
      onChange={draft => setFileEditor(current => current && ({ ...current, draft, dirty: true }))}
      onCoverChange={cover => { if (cover && cover.image.size > 6 * 1024 * 1024) { setError("Choose a cover smaller than 6 MB."); return; } setFileEditor(current => current && ({ ...current, cover, dirty: true })); }} />;
  }
  if (picker) {
    const attached = new Set(displayedFiles.map(entry => entry.fileId));
    const available = new Set(snapshot.items.filter(item => item.media === "pdf").map(item => JSON.stringify([item.sourceId, item.path])));
    const candidates = [...new Map(snapshot.catalogue.flatMap(entry => entry.files).filter(entry => !attached.has(entry.fileId) && available.has(JSON.stringify([entry.sourceId, entry.path]))).map(entry => [entry.fileId, entry])).values()]
      .sort((a,b) => a.path.localeCompare(b.path));
    const matches = (value: string) => value.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase());
    return <PanelSurface><PanelHeader title="Choose from Library"
      leading={<PanelNavButton direction="back" aria-label="Back" disabled={saving} onClick={() => setPicker(false)} />}
      trailing={<PanelButton variant="icon" bordered icon="check" aria-label="Save selection" disabled={saving || !selectedFiles.length} onClick={() => void attachFiles()} />} />
      <PanelBody gap="md"><PanelFormField label="Filter"><input value={filter} onChange={event => setFilter(event.currentTarget.value)} /></PanelFormField>
      {error && <p role="alert">{error}</p>}
      <PanelGroupedTable>{candidates.filter(entry => matches(entry.path)).map(entry => <PanelTableCell key={entry.fileId} layout="stack" title={entry.path.split("/").at(-1) ?? entry.path} subtitle={entry.path} aria-pressed={selectedFiles.includes(entry.fileId)} disabled={saving} actions={selectedFiles.includes(entry.fileId) && <AppIcon name="check" size={18} />} onClick={() => setSelectedFiles(current => current.includes(entry.fileId) ? current.filter(id => id !== entry.fileId) : [...current, entry.fileId])} />)}</PanelGroupedTable>
      {!candidates.filter(entry => matches(entry.path)).length && <p className="plato-page-empty">No matching library files.</p>}
      </PanelBody></PanelSurface>;
  }

  if (activePicker === "authors") {
    return (
      <AuthorsPicker
        selected={draft.authors}
        onToggle={toggleAuthor}
        onBack={() => setActivePicker(null)}
      />
    );
  }

  if (activePicker === "tags") {
    return (
      <TagsPicker
        selected={draft.tags}
        suggestedTags={openLibraryTags}
        onToggle={toggleTag}
        onBack={() => setActivePicker(null)}
      />
    );
  }

  return (
    <PanelSurface as="form" className="personal-book-info" onSubmit={(event) => void save(event)}>
      <PanelHeader
        leading={onBack ? <PanelNavButton direction="back" aria-label="Back" title="Back" disabled={saving} onClick={onBack} /> : undefined}
        title="Book Info"
        trailing={
          <PanelButton
            type="submit"
            variant="icon"
            bordered
            icon="check"
            iconSize={20}
            aria-label="Save"
            title="Save"
            disabled={(!createLogicalWork && Boolean(work.catalogueWorkId)) || saving || !draft.title.trim() || !hasChanges}
          />
        }
      />
      <PanelBody gap="md" className="plato-form-body">
        {createLogicalWork && <p role="note">Book information and any selected Work cover will be public. Library PDFs and File Info remain private.</p>}
        {created && <p role="status">Book Info saved. Finish the remaining hosted uploads or go back to the Work.</p>}
        <PanelFormField as="section" label="Files"><PanelGroupedTable>
          {work.hostedFiles?.map(entry => <PanelTableCell key={entry.id} layout="stack" className={`catalogue-file-row${work.hostedFileUrls?.[entry.filename] ? "" : " catalogue-file-row--unavailable"}`} title={entry.filename} subtitle={["Hosted", entry.volume_index ? `Volume ${entry.volume_index}` : undefined, entry.edition].filter(Boolean).join(" · ")} />)}
          {displayedFiles.map(entry => {
            const filename = entry.path.split("/").at(-1) ?? entry.path;
            const available = snapshot.items.some(item => item.media === "pdf" && item.sourceId === entry.sourceId && item.path === entry.path);
            const armed = armedRemoval === entry.associationId;
            return <div key={entry.associationId} className="catalogue-file-entry catalogue-file-entry--removable">
              <PanelTableCell layout="stack" className={`catalogue-file-row${available ? "" : " catalogue-file-row--unavailable"}`} title={filename} actions={!createLogicalWork && <AppIcon name="chevron-forward" size={16} />}
                subtitle={[entry.volumeIndex ? `Volume ${entry.volumeIndex}` : undefined, entry.editionLabel, entry.pageRange.end === null ? undefined : `${entry.pageRange.end - entry.pageRange.start + 1} pages`].filter(Boolean).join(" · ")}
                disabled={editingLocked} onClick={createLogicalWork ? undefined : () => { setArmedRemoval(undefined); openFileInfo(entry); }} />
              <PanelButton variant="icon" icon="minus-circle" size="sm" iconSize={20}
                className={`catalogue-file-action catalogue-file-remove${armed ? " is-armed" : ""}`} tone={armed ? "danger" : "default"}
                aria-label={armed ? `Confirm removal of ${filename}` : `Remove ${filename}`} aria-pressed={armed}
                title={armed ? "Click again to remove from Work" : "Remove from Work"} disabled={editingLocked || (createLogicalWork && displayedFiles.length <= 1)}
                onBlur={() => setArmedRemoval(current => current === entry.associationId ? undefined : current)}
                onKeyDown={event => { if (event.key === "Escape") setArmedRemoval(undefined); }}
                onClick={() => { if (armed) void removeFile(entry); else setArmedRemoval(entry.associationId); }} />
            </div>;
          })}
          {createLogicalWork && user?.role === "admin" && <>
            {pendingUploads.map((upload, index) => <PanelTableCell key={`${upload.name}:${index}`} title={upload.name} subtitle="Pending hosted upload" actions={<PanelButton variant="icon" icon="minus-circle" aria-label={`Remove ${upload.name}`} disabled={saving} onClick={() => setPendingUploads(current => current.filter(entry => entry !== upload))} />} />)}
            <PanelTableCell className="catalogue-file-row catalogue-file-row--upload" icon={<span className="catalogue-file-action"><AppIcon name="upload" size={20} /></span>} title="Upload file" disabled={saving} onClick={() => uploadInput.current?.click()} />
            <input ref={uploadInput} type="file" accept="application/pdf,.pdf" multiple hidden disabled={saving} onChange={event => {
              const uploads = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = "";
              if (uploads.some(upload => !/\.pdf$/i.test(upload.name) || upload.size > 200 * 1024 * 1024)) { setError("Choose PDF files no larger than 200 MB."); return; }
              setPendingUploads(current => [...current, ...uploads]);
            }} />
          </>}
          <PanelTableCell className="catalogue-file-row catalogue-file-row--upload" icon={<span className="catalogue-file-action"><AppIcon name="books-vertical" size={20} /></span>} title="Choose from Library" disabled={editingLocked} onClick={openPicker} />
        </PanelGroupedTable></PanelFormField>
        <PanelFormFieldset disabled={editingLocked || Boolean(work.catalogueWorkId)}>
          <PanelFormField label="Title">
            <input required value={work.catalogueWorkId ? work.title : draft.title} onChange={(event) => edit("title", event.currentTarget.value)} />
          </PanelFormField>
          <PanelFormField as="div" label="Authors">
            <PanelTokenField
              items={(work.catalogueWorkId ? tokensFromWork(work) : draft.authors).map((author, index) => ({
                key: author.id ? `id:${author.id}` : `name:${author.name}:${index}`,
                label: author.name,
              }))}
              disabled={editingLocked || Boolean(work.catalogueWorkId)}
              onRemove={(index) => updateAuthors(draft.authors.filter((_, i) => i !== index))}
              onAdd={() => setActivePicker("authors")}
            />
          </PanelFormField>
          <PanelFormField as="div" label="Tags">
            <PanelTokenField
              items={(work.catalogueWorkId ? work.tags : draft.tags).map((tag, index) => ({
                key: `tag:${tag}:${index}`,
                label: formatTagLabel(tag),
              }))}
              disabled={editingLocked || Boolean(work.catalogueWorkId)}
              onRemove={(index) => updateTags(draft.tags.filter((_, i) => i !== index))}
              onAdd={() => setActivePicker("tags")}
            />
          </PanelFormField>
          <PanelFormField label="Introduction">
            <PanelAutoGrowTextarea
              value={work.catalogueWorkId ? work.description : draft.description}
              onChange={(event) => edit("description", event.currentTarget.value)}
            />
          </PanelFormField>
        </PanelFormFieldset>
        {draft.revision !== work.revision && edited && (
          <PanelButton variant="bordered" size="sm" onClick={() => {
            setDraft(makeDraft(work, path)); touched.current.clear(); setChosen(undefined); setEdited(false); setError("");
          }}>Reload latest</PanelButton>
        )}
        {error && <p role="alert">{error}</p>}
        {saving && <output aria-live="polite">Saving…</output>}
        {!work.catalogueWorkId && <PanelFormField as="section" label="Cover" aria-label="Cover">
          <BookCoverGrid
            selected={selected}
            disabled={editingLocked}
            primaryTiles={coverFiles.length ? pdfCoverTile(coverFiles[0]) : <ReaderFilePreviewTile file={{ id: "missing-pdf", name: "No PDF available", unavailable: true }} active={active} selected={false} showName={false} deferFallback />}
            additionalTiles={coverFiles.slice(1).map(pdfCoverTile)}
            trailingTile={!searchingOnline && <button type="button" className="personal-book-info__cover-choice personal-book-info__cover-search" aria-label="Search online" title="Search online" disabled={saving || !draft.title.trim()} onClick={() => {
              setSearchingOnline(true);
              setLookupStatus("");
              setLookup({ title: draft.title.trim(), author: draft.authors[0]?.name.trim() || "", isbn: file?.edition.isbn });
            }}><AppIcon name="search" size={28} /></button>}
            skeletonCount={searchingOnline ? 4 : 0}
            candidates={openLibraryCovers}
            onSelect={(candidate) => {
              if (candidate.id === selected?.id && !candidate.match) return;
              if (candidate.source && (!createLogicalWork || typeof candidate.source !== "string" || /^https:\/\/covers\.openlibrary\.org\/b\/id\/[1-9]\d{0,15}-M\.jpg$/.test(candidate.source))) setChosen(candidate);
              const match = candidate.match;
              if (match) {
                setDraft((current) => matchWork(current, match, touched.current));
                void resolveAndMergeCandidateAuthors(match);
              }
              setEdited(true);
              setError("");
            }}
            onUpload={(file) => {
              if (file.size > 6 * 1024 * 1024) {
                setError("Choose a cover smaller than 6 MB.");
                return;
              }
              const upload = { id: "upload", source: file, label: "Uploaded cover" };
              setChosen(upload);
              setEdited(true);
              setError("");
            }}
          />
          {!searchingOnline && lookupStatus && <small role="status">{lookupStatus}</small>}
          {pdf.failed && <small role="status">PDF previews unavailable.</small>}
        </PanelFormField>}
        {googleMatches.length > 0 && <section className="personal-metadata-lookup" aria-label="Google Books">
          <h3>Google Books</h3>
          <ul>
            {googleMatches.map((match) => (
              <li key={match.reference.id}>
                <PanelButton variant="text" size="sm" disabled={saving} onClick={() => {
                  setDraft((current) => matchWork(current, match, touched.current));
                  setEdited(true);
                }}>{match.work.title}</PanelButton>
                <a href={googleBookURL(match.reference.id)} target="_blank" rel="noreferrer">Open on Google Books</a>
              </li>
            ))}
          </ul>
        </section>}
        {draft.reference?.provider === "google-books" &&
          <a className="personal-metadata-lookup" href={googleBookURL(draft.reference.id)} target="_blank" rel="noreferrer">Google Books</a>}
        {(googleMatches.length > 0 || draft.reference?.provider === "google-books") &&
          <img className="personal-metadata-attribution" src={googleAttribution} alt="Powered by Google" referrerPolicy="no-referrer" />}
      </PanelBody>
      {onOpenReader && !createLogicalWork && <PanelFooter trailing={<PanelButton variant="borderless" disabled={saving} onClick={onOpenReader}>Open PDF</PanelButton>} />}
    </PanelSurface>
  );
}
