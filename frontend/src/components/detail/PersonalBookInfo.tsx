import { useAuth } from "../AuthContext";
import { requireAccountScope } from "../../application/accountScope";
import { itemKey } from "../../domain/fileAssociations";
import type { CatalogueWork, MetadataCandidate, MetadataLookup } from "../../application/catalogueRecords";
import { pdfTitleFromPath, type CatalogueFile, type LibraryPdf } from "../../domain/catalogue";
import { publicationPositionLabel, parsePublicationIndex } from "../../domain/publication";
import { libraryAssociationKey } from "../../../../shared/fileAssociation.mjs";
import { catalogueAssociationIndex } from "../../application/catalogueProjection";
import { readingRangeLength, readingRangeFromCount } from "../../../../shared/readingRange.mjs";
import { readerFileSummary } from "../../utils/filePresentation";
import { ContributorRoleField, type ContributorRole } from "./ContributorFields";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { authorRecordToToken, resolveAuthors, type AuthorToken } from "../../services/authorsService";
import { personalAPI } from "../../services/personalCatalogue";
import {
  PanelBody,
  PanelButton,
  PanelFormField,
  PanelHeader,
  PanelIssue,
  PanelGroupedTable,
  PanelTableCell,
  PanelNavButton,
  usePanelSubmission,
  PanelSurface,
} from "../../ui/panel";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { LibraryFileRow, libraryFileMatches } from "../LibraryFileRow";
import { AppIcon } from "../AppIcon";
import { AuthorsPicker } from "./AuthorsPicker";
import type { CoverCandidate } from "./BookCoverGrid";
import { BibliographyEditorFields, parsePublicationYear } from "./BibliographyEditorFields";
import { EditorCoverFields } from "./EditorCoverFields";
import { ReaderFilePreviewTile } from "./ReaderFilePreviewTile";
import { FileInfoEditor, type FileDraft, type FileCoverDraft } from "./CatalogueFileDetails";
import { prepareJpegUpload } from "../../utils/imageProcessing";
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
  publicationYear: work.publicationYear == null ? "" : String(work.publicationYear),
  authors: tokensFromWork(work),
  translators: (work.translators ?? []).map(name => ({ name } as AuthorToken)),
  editors: (work.editors ?? []).map(name => ({ name } as AuthorToken)),
  tags: work.tags,
  description: work.description, reference: work.reference,
});
type Draft = ReturnType<typeof makeDraft>;
type EditableField = "title" | "publicationYear" | ContributorRole | "tags" | "description";

function matchWork(current: Draft, match: MetadataCandidate, touched: ReadonlySet<EditableField>) {
  const { work, reference } = match;
  const matchedTokens: AuthorToken[] = (match.authorRefs?.length
    ? match.authorRefs.map((ref) => ({ name: ref.name }))
    : work.authors.map((name) => ({ name })));
  return {
    ...current,
    title: touched.has("title") ? current.title : work.title || current.title,
    publicationYear: touched.has("publicationYear") || work.publicationYear == null ? current.publicationYear : String(work.publicationYear),
    authors: touched.has("authors") ? current.authors : matchedTokens.length ? matchedTokens : current.authors,
    translators: touched.has("translators") || !work.translators?.length ? current.translators : work.translators.map(name => ({name})),
    editors: touched.has("editors") || !work.editors?.length ? current.editors : work.editors.map(name => ({name})),
    tags: touched.has("tags") ? current.tags : work.tags.length ? work.tags : current.tags,
    description: touched.has("description") ? current.description : work.description || current.description,
    reference,
  };
}

export function PersonalBookInfo({ work, active, file, pdf, onBack, onSaved }: {
  work: CatalogueWork;
  active: boolean;
  file?: CatalogueFile;
  pdf: { pageCount?: number; failed: boolean };
  onBack?: () => void;
  onSaved: (saved?: CatalogueWork) => void;
}) {
  const { scope } = useAuth();
  const { library, snapshot } = usePersonalLibrary();
  const path = file?.path ?? "";
  const [draft, setDraft] = useState(() => makeDraft(work, path));
  const [chosen, setChosen] = useState<CoverCandidate>();
  const [edited, setEdited] = useState(false);
  const { saving, beginSaving, endSaving } = usePanelSubmission();
  const [error, setError] = useState("");
  const [openLibraryCovers, setOpenLibraryCovers] = useState<CoverCandidate[]>([]);
  const [openLibraryTags, setOpenLibraryTags] = useState<string[]>([]);
  const [googleMatches, setGoogleMatches] = useState<MetadataCandidate[]>([]);
  const [lookup, setLookup] = useState<{ title: string; author: string; isbn?: string }>();
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [lookupStatus, setLookupStatus] = useState("");
  const [personRole, setPersonRole] = useState<ContributorRole>("authors");
  const [activePicker, setActivePicker] = useState<"authors" | "tags" | null>(null);
  const touched = useRef(new Set<EditableField>());
  const resolvedWorkRef = useRef<string | null>(null);
  const displayedFiles = work.files;
  const editingLocked = saving;
  const [fileEditor, setFileEditor] = useState<{ file: CatalogueFile; revision: number; draft: FileDraft; cover?: FileCoverDraft; dirty: boolean }>();
  const [armedRemoval, setArmedRemoval] = useState<string>();
  const [picker, setPicker] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const pickerRevision = useRef(0);
  const account = useRef(scope);
  function requireAccount() { requireAccountScope(account.current); }
  function openFileInfo(entry: CatalogueFile) {
    setError("");
    if (edited && draft.revision !== work.revision) { setError("Work changed. Reload latest before editing File Info."); return; }
    setFileEditor({ file: entry, revision: work.revision, dirty: false, draft: {
      title: entry.title, authors: entry.authors, translators: entry.translators, editors: entry.editors, introduction: entry.introduction,
      edition: entry.editionLabel ?? "", volumeIndex: String(entry.volumeIndex || ""), partIndex: String(entry.partIndex || ""),
      firstPage: String(entry.pageRange.start), pageCount: String(readingRangeLength(entry.pageRange) ?? 0),
    } });
  }
  function openPicker() {
    setError("");
    if (edited && draft.revision !== work.revision) { setError("Work changed. Reload latest before adding files."); return; }
    setFilter(""); setSelectedFiles([]); pickerRevision.current = work.revision; setPicker(true);
  }
  async function attachFiles() {
    if (saving || !selectedFiles.length) return;
    if (!beginSaving()) return;
    setError("");
    try {
      requireAccount();
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/works/${work.id}/files`, {
        method: "POST", body: JSON.stringify({ revision: pickerRevision.current, fileIds: selectedFiles }),
      });
      requireAccount(); library.updateCatalogue([catalogueWork]); setPicker(false);
      setDraft(current => ({ ...current, revision: catalogueWork.revision }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t add files."); }
    finally { endSaving(); }
  }
  async function removeFile(entry: CatalogueFile) {
    if (saving) return;
    setArmedRemoval(undefined); setError("");
    if (edited && draft.revision !== work.revision) { setError("Work changed. Reopen Work Info before removing a file."); return; }
    // Local quotes must be imported first; their source cannot be validated after detach.
    if (snapshot.preferences.reading[libraryAssociationKey(work.id, entry.associationId)]?.quotes?.length ||
        snapshot.preferences.reading[itemKey(entry.sourceId, entry.path)]?.quotes?.length) {
      setError("Import the local quotes before removing this file association."); return;
    }
    if (!beginSaving()) return;
    try {
      requireAccount();
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/works/${work.id}/files/${entry.associationId}`, {
        method: "DELETE", body: JSON.stringify({ revision: work.revision }),
      });
      requireAccount(); library.updateCatalogue([catalogueWork]);
      setDraft(current => ({ ...current, revision: catalogueWork.revision }));
      setChosen(current => current?.pdfPage?.sourceId === entry.sourceId && current.pdfPage.path === entry.path ? undefined : current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t remove file association."); }
    finally { endSaving(); }
  }
  async function saveFileInfo() {
    if (!fileEditor || saving) return;
    const { draft, file: entry, revision, cover } = fileEditor;
    const firstPage = Number(draft.firstPage), count = Number(draft.pageCount);
    let volumeIndex: number | null, partIndex: number | null;
    try { volumeIndex = parsePublicationIndex(draft.volumeIndex); partIndex = parsePublicationIndex(draft.partIndex); }
    catch { setError("Check Volume and Part."); return; }
    const range = readingRangeFromCount(firstPage, count);
    if (!range || (volumeIndex !== null && (!Number.isSafeInteger(volumeIndex) || volumeIndex < 1))) {
      setError("Check Page one, Page count and Volume."); return;
    }
    if (!beginSaving()) return;
    setError("");
    try {
      requireAccount();
      const metadata = JSON.stringify({ revision, title: draft.title, authors: draft.authors, translators: draft.translators, editors: draft.editors, introduction: draft.introduction, firstPage, endPage: range.end, volumeIndex, partIndex, editionLabel: draft.edition, clearCover: cover === null, coverPage: cover?.page });
      let body: string | FormData = metadata;
      if (cover) {
        body = new FormData();
        body.append("metadata", metadata);
        body.append("file", await prepareJpegUpload(cover.image));
      }
      requireAccount();
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/works/${work.id}/files/${entry.associationId}`, { method: "PUT", body });
      requireAccount(); library.updateCatalogue([catalogueWork]); setDraft(current => ({ ...current, revision: catalogueWork.revision })); setFileEditor(undefined);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t save File Info."); }
    finally { endSaving(); }
  }

  const [detectedExtent, setDetectedExtent] = useState<{ file: CatalogueFile; total: number; revision: number }>();
  const pendingExtent = detectedExtent?.revision === work.revision && work.files.some(entry => entry.associationId === detectedExtent.file.associationId && entry.pageRange.end == null) ? detectedExtent : undefined;
  const selectedPdf = chosen ? chosen.pdfPage : work.coverPdfPage;
  const currentCover = work.coverUrl ? { id: work.coverUrl, source: work.coverUrl, label: "Current cover" } : undefined;
  const coverFiles = displayedFiles.length <= 1 ? displayedFiles : displayedFiles.filter(entry => entry.associationId === file?.associationId);
  const selectedInWindow = selectedPdf &&
    coverFiles.some((entry) => entry.sourceId === selectedPdf.sourceId && entry.path === selectedPdf.path && Number.isSafeInteger(selectedPdf.page) && selectedPdf.page > 0) &&
    snapshot.items.some((item) => item.sourceId === selectedPdf.sourceId && item.path === selectedPdf.path);
  const selected = selectedInWindow ? undefined : chosen ?? currentCover;
  function pdfCoverTile(entry: CatalogueFile) {
    const id = entry.associationId;
    const preview = snapshot.items.find(item => item.sourceId === entry.sourceId && item.path === entry.path);
    const selectedPage = selectedPdf?.sourceId === entry.sourceId && selectedPdf.path === entry.path && Number.isSafeInteger(selectedPdf.page) && selectedPdf.page > 0 ? selectedPdf.page : undefined;
    return <ReaderFilePreviewTile key={id} file={{ id, name: entry.path.split("/").at(-1) ?? entry.path, preview, unavailable: !preview }}
      library={library} active={active} disabled={editingLocked}
      onPageCount={total => { if (!saving && entry.pageRange.end == null && Number.isSafeInteger(total) && total >= entry.pageRange.start) setDetectedExtent({ file: entry, total, revision: work.revision }); }} selected={selectedPage !== undefined} selectedPage={selectedPage} showName={false} deferFallback
      onSelectPage={(page, image) => { setChosen({ id: `pdf:${id}:${page}`, source: image, label: `PDF page ${page}`, pdfPage: { sourceId: entry.sourceId, path: entry.path, page } }); setEdited(true); setError(""); }} />;
  }
  const hasChanges = edited || Boolean(pendingExtent);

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
    touched.current.add(personRole);
    setDraft((current) => ({ ...current, [personRole]: next }));
    setEdited(true);
  }

  function toggleAuthor(token: AuthorToken) {
    const exists = draft[personRole].some(
      (entry) =>
        (token.id !== undefined && entry.id === token.id) ||
        entry.name.trim().toLowerCase() === token.name.trim().toLowerCase(),
    );
    const next = exists
      ? draft[personRole].filter(
          (entry) =>
            !(
              (token.id !== undefined && entry.id === token.id) ||
              entry.name.trim().toLowerCase() === token.name.trim().toLowerCase()
            ),
        )
      : [...draft[personRole], token];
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
      requireAccount();
      const resolved = await resolveAuthors({ authors: refs });
      requireAccount();
      if (resolved.length && !touched.current.has("authors")) {
        setDraft((current) => ({ ...current, authors: resolved.map(authorRecordToToken) }));
      }
    } catch {
      /* Keep match author names even if Open Library author enrichment fails. */
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !draft.title.trim() || !hasChanges) return;
    if (!beginSaving()) return;
    setError("");
    try {
      requireAccount();
      let catalogueWork = work;
      // A detected file extent is a file operation, not a Work metadata edit.
      // Acknowledge a successful Work write before attempting any later file write.
      if (edited) {
        const cover = chosen?.source ?? work.coverUrl;
        const pdfOrigin = chosen?.pdfPage;
        const image = cover instanceof File ? cover : undefined;
        const metadata = JSON.stringify({
          revision: draft.revision,
          replaceCover: Boolean(chosen),
          coverPdfPage: pdfOrigin,
          work: {
            title: draft.title,
            publicationYear: parsePublicationYear(draft.publicationYear),
            authors: draft.authors.map((author) => author.name),
            translators: draft.translators.map(author => author.name), editors: draft.editors.map(author => author.name),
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
          body.append("file", await prepareJpegUpload(image));
        }
        requireAccount();
        ({ catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>("/api/personal-catalogue/works/" + work.id, {
          method: "PUT", body, timeoutMs: image instanceof File ? 30_000 : undefined,
        }));
        requireAccount();
        library.updateCatalogue([catalogueWork]);
        setDraft(makeDraft(catalogueWork, path));
        touched.current.clear();
        setChosen(undefined);
        setEdited(false);
        setGoogleMatches([]);
        if (pendingExtent) setDetectedExtent({ ...pendingExtent, revision: catalogueWork.revision });
      }
      if (pendingExtent) {
        const entry = catalogueWork.files.find(candidate => candidate.associationId === pendingExtent.file.associationId);
        if (entry && entry.pageRange.end == null && entry.pageRange.start <= pendingExtent.total) {
          const metadata = { revision: catalogueWork.revision, firstPage: entry.pageRange.start, endPage: pendingExtent.total, volumeIndex: entry.volumeIndex ?? null, partIndex: entry.partIndex ?? null, editionLabel: entry.editionLabel };
          requireAccount();
          catalogueWork = (await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/works/${work.id}/files/${entry.associationId}`, { method: "PUT", body: JSON.stringify(metadata) })).catalogueWork;
          requireAccount(); library.updateCatalogue([catalogueWork]);
        }
        setDetectedExtent(undefined);
      }
      setDraft(makeDraft(catalogueWork, path));
      touched.current.clear();
      setChosen(undefined);
      setEdited(false);
      setGoogleMatches([]);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save Work Info.");
    } finally {
      endSaving();
    }
  }

  if (fileEditor) {
    const entry = fileEditor.file;
    const preview = snapshot.items.find(item => item.sourceId === entry.sourceId && item.path === entry.path);
    const cover = fileEditor.cover;
    return <FileInfoEditor filename={entry.path.split("/").at(-1) ?? entry.path} draft={fileEditor.draft} active={active}
      preview={preview} library={library} saving={saving} dirty={fileEditor.dirty} error={error} onDismissError={() => setError("")}
      currentFileCover={cover === undefined ? entry.coverUrl ? { source: entry.coverUrl, page: entry.coverPdfPage } : undefined : cover ? { source: cover.image, page: cover.page } : undefined}
      onBack={() => { setFileEditor(undefined); setError(""); }} onSave={() => void saveFileInfo()}
      onChange={draft => setFileEditor(current => current && ({ ...current, draft, dirty: true }))}
      onCoverChange={cover => { if (cover && cover.image.size > 6 * 1024 * 1024) { setError("Choose a cover smaller than 6 MB."); return; } setFileEditor(current => current && ({ ...current, cover, dirty: true })); }} />;
  }
  if (picker) {
    const attached = new Set(displayedFiles.map(entry => entry.fileId));
    const available = new Set(snapshot.items.filter(item => item.media === "pdf").map(item => itemKey(item.sourceId, item.path)));
    const candidates = snapshot.pdfFiles.filter(entry => !attached.has(entry.fileId) && available.has(itemKey(entry.sourceId, entry.path)))
      .sort((a,b) => a.path.localeCompare(b.path));
    const associations = catalogueAssociationIndex(snapshot.catalogue).logicalByFileId;
    const entriesFor = (entry: LibraryPdf) => associations.get(entry.fileId) ?? [];
    const matches = candidates.filter(entry => libraryFileMatches(entry, entriesFor(entry), filter));
    return <PanelSurface><PanelHeader title="Library"
      leading={<PanelNavButton direction="back" aria-label="Back" disabled={saving} onClick={() => setPicker(false)} />}
      trailing={<PanelNavButton direction="save" loading={saving} aria-label="Save selection" disabled={saving || !selectedFiles.length} onClick={() => void attachFiles()} />} />
      {error && <PanelIssue key={error} message={error} onDismiss={() => setError("")} />}
      <PanelBody gap="md"><input type="search" className="reader-panel-search" aria-label="Find in files" placeholder="Find in files…" value={filter} onChange={event => setFilter(event.currentTarget.value)} />
      <PanelGroupedTable>{matches.map(entry => <LibraryFileRow key={entry.fileId} file={entry} associations={entriesFor(entry)} selected={selectedFiles.includes(entry.fileId)} disabled={saving} actions={selectedFiles.includes(entry.fileId) && <AppIcon name="check" size={18} />} onClick={() => setSelectedFiles(current => current.includes(entry.fileId) ? current.filter(id => id !== entry.fileId) : [...current, entry.fileId])} />)}</PanelGroupedTable>
      {!matches.length && <p className="plato-page-empty">No matching library files.</p>}
      </PanelBody></PanelSurface>;
  }

  if (activePicker === "authors") {
    return (
      <AuthorsPicker
        role={personRole}
        selected={draft[personRole]}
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
        title="Work Info"
        trailing={
          <PanelNavButton
            direction="save"
            type="submit"
            loading={saving}
            aria-label="Save"
            title="Save"
            disabled={Boolean(work.catalogueWorkId) || saving || !draft.title.trim() || !hasChanges}
          />
        }
      />
      {(error || (draft.revision !== work.revision && edited) || pdf.failed) && <PanelIssue
        key={error || (draft.revision !== work.revision && edited ? `revision:${work.revision}` : "pdf-preview")}
        message={error || (draft.revision !== work.revision && edited ? "Work Info changed since this draft was opened." : "PDF previews unavailable.")}
        onDismiss={error ? () => setError("") : undefined}
        action={draft.revision !== work.revision && edited ? <PanelButton variant="bordered" size="sm" onClick={() => {
          setDraft(makeDraft(work, path)); touched.current.clear(); setChosen(undefined); setEdited(false); setError("");
        }}>Reload latest</PanelButton> : undefined} />}
      <PanelBody gap="md" className="plato-form-body">
        <PanelFormField as="section" label="Files"><PanelGroupedTable>
          {work.hostedFiles?.map(entry => <div key={entry.id} className="catalogue-file-entry catalogue-file-entry--removable">
            <PanelTableCell layout="stack" className={`catalogue-file-row${work.hostedFileUrls?.[entry.filename] ? "" : " catalogue-file-row--unavailable"}`} title={entry.title || entry.filename} subtitle={readerFileSummary(publicationPositionLabel(entry.volume_index, entry.part_index), entry.edition)} />
            <PanelButton variant="icon" icon="minus-circle" size="sm" iconSize={20} className="catalogue-file-action catalogue-file-remove catalogue-file-remove--locked" aria-label={`Cannot remove ${entry.filename}`} disabled />
          </div>)}
          {displayedFiles.map(entry => {
            const filename = entry.path.split("/").at(-1) ?? entry.path;
            const available = snapshot.items.some(item => item.media === "pdf" && item.sourceId === entry.sourceId && item.path === entry.path);
            const armed = armedRemoval === entry.associationId;
            return <div key={entry.associationId} className="catalogue-file-entry catalogue-file-entry--removable">
              <PanelTableCell layout="stack" className={`catalogue-file-row${available ? "" : " catalogue-file-row--unavailable"}`} title={entry.title || filename} actions={<AppIcon name="chevron-forward" size={16} />}
                subtitle={readerFileSummary(publicationPositionLabel(entry.volumeIndex, entry.partIndex), entry.editionLabel)}
                disabled={editingLocked} onClick={() => { setArmedRemoval(undefined); openFileInfo(entry); }} />
              <PanelButton variant="icon" icon={armed ? "minus-circle-fill" : "minus-circle"} size="sm" iconSize={20}
                className={`catalogue-file-action catalogue-file-remove${armed ? " is-armed" : ""}`} tone={armed ? "danger" : "default"}
                aria-label={armed ? `Confirm removal of ${filename}` : `Remove ${filename}`} aria-pressed={armed}
                title={armed ? "Confirm removal" : "Remove"} disabled={editingLocked}
                onBlur={() => setArmedRemoval(current => current === entry.associationId ? undefined : current)}
                onKeyDown={event => { if (event.key === "Escape") setArmedRemoval(undefined); }}
                onClick={() => { if (armed) void removeFile(entry); else setArmedRemoval(entry.associationId); }} />
            </div>;
          })}
          <PanelTableCell className="catalogue-file-row catalogue-file-row--upload" icon={<span className="catalogue-file-action"><AppIcon name="books-vertical" size={20} /></span>} title="Choose from Library" disabled={editingLocked} onClick={openPicker} />
        </PanelGroupedTable></PanelFormField>
        <BibliographyEditorFields disabled={editingLocked || Boolean(work.catalogueWorkId)}
          title={work.catalogueWorkId ? work.title : draft.title} titleRequired onTitleChange={value => edit("title", value)}
          publicationYear={{ value: draft.publicationYear, onChange: value => edit("publicationYear", value) }}
          contributors={<ContributorRoleField role={personRole} onRoleChange={setPersonRole}
            items={(work.catalogueWorkId ? personRole === "authors" ? tokensFromWork(work) : (work[personRole] ?? []).map(name => ({ name } as AuthorToken)) : draft[personRole]).map((author, index) => ({
              key: author.id ? `id:${author.id}` : `name:${author.name}:${index}`,
              label: author.name,
            }))}
            disabled={editingLocked || Boolean(work.catalogueWorkId)}
            onRemove={(index) => updateAuthors(draft[personRole].filter((_, i) => i !== index))}
            onAdd={() => setActivePicker("authors")}
          />}
          genres={{ values: work.catalogueWorkId ? work.tags : draft.tags, onRemove: index => updateTags(draft.tags.filter((_, i) => i !== index)), onAdd: () => setActivePicker("tags") }}
          introduction={work.catalogueWorkId ? work.description : draft.description} onIntroductionChange={value => edit("description", value)} />

        {!work.catalogueWorkId && <EditorCoverFields
            selected={selected}
            disabled={editingLocked}
            primaryTiles={coverFiles.length ? pdfCoverTile(coverFiles[0]) : displayedFiles.length > 1 ? undefined : <ReaderFilePreviewTile file={{ id: "missing-pdf", name: "No PDF available", unavailable: true }} active={active} selected={false} showName={false} deferFallback />}
            lookup={{ pending: searchingOnline, disabled: saving || !draft.title.trim(), status: lookupStatus, onSearch: () => {
              setSearchingOnline(true);
              setLookupStatus("");
              setLookup({ title: draft.title.trim(), author: draft.authors[0]?.name.trim() || "", isbn: file?.edition.isbn });
            } }}
            candidates={openLibraryCovers}
            onSelect={(candidate) => {
              if (candidate.id === selected?.id && !candidate.match) return;
              if (candidate.source) setChosen(candidate);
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

          />}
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
    </PanelSurface>
  );
}
