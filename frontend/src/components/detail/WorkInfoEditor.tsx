import { matchesSavedCover, workInfoWrite } from "../../services/workInfoRequests";
import { ConfirmAction } from "../../ui/panel/PanelConfirmation";
import { EditorForm, EditorRemovalButton } from "../../ui/editor";
import { admitMutation, admitRecoverableMutation, membershipResources, hostedFiles, workBibliography, type MutationResource, type MutationLease } from "../../application/mutationAdmission";
import { MutationRejectedError } from "../../application/mutationLifecycle";
import { pendingHostedUpload, restoreHostedUploadAdmission, retainHostedUpload, stopHostedUploadReplay, releaseHostedUpload, hostedUploadReceipt, executeHostedUpload, checkHostedUploadReceipt, HostedUploadSuperseded, type HostedUploadAcknowledgement } from "../../services/hostedUploadRecovery";
import { MutationCheckpoints, type ReviewSavedState } from "../../application/mutationCheckpoints";
import { useEditorMetadataDiscovery } from "../../hooks/useEditorMetadataDiscovery";
import { invalidateQueries } from "../../application/queryInvalidation";
import { isCurrentAccountScope, requireAccountScope } from "../../application/accountScope";
import type { CatalogueWork, MetadataCandidate, CatalogueFileDetails } from "../../application/catalogueRecords";
import type { LibraryPdf, CatalogueFile } from "../../domain/catalogue";
import { itemKey } from "../../domain/fileAssociations";
import { publicationPositionLabel, parsePublicationIndex } from "../../domain/publication";
import { libraryAssociationKey } from "../../../../shared/fileAssociation.mjs";
import { isReadingRange } from "../../../../shared/readingRange.mjs";
import { ContributorRoleField, type ContributorRole } from "./ContributorFields";
import { readerFileSummary } from "../../utils/filePresentation";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { ReaderPreviewRetention } from "./ReaderPreviewNavigation";
import { useReaderPreviewCache } from "../../hooks/useReaderPreviewCache";
import { enrichAuthorsAfterSave, type AuthorToken } from "../../services/authorsService";
import { useAuth } from "../AuthContext";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { acknowledgedCatalogueWork } from "../../services/personalCatalogue";
import { exactFileAttachment, exactFileDetachment, matchesPrivateFile, privateWrite, readPersonalCatalogueForReview, readPersonalWorkReview } from "../../services/personalCatalogueReview";
import type { Work } from "../../types";
import {
  PanelButton,
  PanelFooter,
  PanelIssue,
  SkeletonStatus,
  usePanelSubmission,
} from "../../ui/panel";
import { requestBody, type RequestOptions } from "../../utils/APIClient";
import { mutationResponseError, readJsonSafe } from "../../utils/apiResponse";
import { prepareJpegUpload } from "../../utils/imageProcessing";
import { WorkFileEditorSection, WorkFileEditorRow, WorkFileEditorAddRow, WorkFileUploadRow } from "./WorkFileEditorSection";
import { AuthorsPicker } from "./AuthorsPicker";
import type { CoverCandidate } from "./BookCoverGrid";
import { BibliographyEditorFields, parsePublicationYear } from "./BibliographyEditorFields";
import { EditorCoverFields } from "./EditorCoverFields";
import { EditorMetadataMatches } from "./EditorMetadataMatches";
import { FileInfoEditor, type FileCoverDraft, type FileDraft } from "./CatalogueFileDetails";
import { ReaderFilePreviewTile } from "./ReaderFilePreviewTile";
import { CatalogueLibraryFiles } from "./CatalogueLibraryFiles";
import { TagsPicker } from "./TagsPicker";
import { applyGenreEdit, listenForGenreEdits, type GenreEdit } from "../../application/genreEdits";
import "./PersonalBookInfo.css";


function tokensFromWork(work: Work): AuthorToken[] {
  return work.authors.map((name) => ({
    name,
    avatarUrl: work.author_avatars?.[name] ?? null,
    bio: work.author_bios?.[name] ?? null,
  }));
}

function makeDraft(work: Work) {
  return {
    title: work.title || "",
    publicationYear: work.publication_year == null ? "" : String(work.publication_year),
    authors: tokensFromWork(work),
    translators: (work.translators ?? []).map(name => ({ name } as AuthorToken)),
    editors: (work.editors ?? []).map(name => ({ name } as AuthorToken)),
    tags: work.tags ?? [],
    introduction: work.introduction ?? "",
    reference: undefined as MetadataCandidate["reference"] | undefined,
  };
}

type Draft = ReturnType<typeof makeDraft>;

function metadataFields(draft: Draft) {
  return {
    title: draft.title.trim(), publicationYear: draft.publicationYear,
    authors: draft.authors.map(author => author.name),
    translators: draft.translators.map(author => author.name), editors: draft.editors.map(author => author.name),
    tags: draft.tags.map(value => value.trim()).filter(Boolean), introduction: draft.introduction,
  };
}
type EditableField = "title" | "publicationYear" | ContributorRole | "tags" | "introduction";
type FileKey = string | File;
type HostedFileSave = { version: string | null; files: CatalogueFileDetails[]; fileVersions?: Work["file_versions"]; fileDocumentVersions?: Work["file_document_versions"]; fileUrls?: Work["files"] };

function matchesFileDraft(file: CatalogueFileDetails, values: ReturnType<typeof fileUpdate>) {
  const normalizeNames = (names?: string[]) => [...new Set((names ?? []).map(name => name.trim().slice(0, 120)).filter(Boolean))].slice(0, 64);
  return file.page_start === values.page_start && file.page_end === values.page_end &&
    file.volume_index === values.volume_index && (file.part_index ?? null) === values.part_index &&
    file.edition === values.edition && (file.title ?? "") === values.title.trim().slice(0, 240) &&
    (file.introduction ?? "") === values.introduction.trim().slice(0, 24000) &&
    JSON.stringify([file.authors ?? [], file.translators ?? [], file.editors ?? []]) ===
      JSON.stringify([normalizeNames(values.authors), normalizeNames(values.translators), normalizeNames(values.editors)]) &&
    (values.publisher === undefined || (file.publisher ?? "").toLowerCase() === values.publisher.toLowerCase());
}
function sameDraft(draft: FileDraft | undefined, values: ReturnType<typeof fileUpdate>) {
  if (!draft) return false;
  try { return JSON.stringify(fileUpdate(draft, "")) === JSON.stringify(values); }
  catch { return false; }
}

function fileDetailsWithoutCover(file: CatalogueFileDetails) {
  return JSON.stringify({ ...file, association_version: undefined, cover_revision: undefined, cover_url: undefined, cover_pdf_page: undefined });
}

function makeFileDraft(file?: CatalogueFileDetails): FileDraft {
  return {
    title: file?.title ?? "", authors: file?.authors ?? [], translators: file?.translators ?? [], editors: file?.editors ?? [], introduction: file?.introduction ?? "",
    volumeIndex: String(file?.volume_index || ""),
    partIndex: String(file?.part_index || ""),
    edition: file?.edition ?? "",
    publisher: file?.publisher ?? "",
    firstPage: String(file?.page_start ?? 1),
    endPage: file?.page_end != null ? String(file.page_end) : "",
  };
}

function fileUpdate(draft: FileDraft, filename: string) {
  const page_start = Number(draft.firstPage);
  const range = { start: page_start, end: draft.endPage.trim() ? Number(draft.endPage) : null };
  if (!isReadingRange(range)) {
    throw new Error("Check Page one and Page end for " + filename + ".");
  }
  const volume_index = parsePublicationIndex(draft.volumeIndex);
  const part_index = parsePublicationIndex(draft.partIndex);
  return { title: draft.title ?? "", authors: draft.authors ?? [], translators: draft.translators ?? [], editors: draft.editors ?? [], introduction: draft.introduction ?? "", publisher: draft.publisher?.trim(), page_start, page_end: range.end, edition: draft.edition.trim() || null, volume_index, part_index };
}

function customUploadName(file: File, draftName?: string) {
  if (draftName === undefined || draftName.trim() === file.name) return;
  const name = draftName.trim();
  const filename = /\.pdf$/i.test(name) ? name : name + ".pdf";
  if (!name || filename.startsWith(".") || /[/\\\p{Cc}]/u.test(filename) || new TextEncoder().encode(filename).length > 240) {
    throw new Error("Enter a valid PDF filename for " + file.name + ".");
  }
  return filename;
}

function checkFileCover(cover: FileCoverDraft, filename: string) {
  const page = cover?.page;
  if (page !== undefined && (!Number.isSafeInteger(page) || page < 1)) {
    throw new Error("Choose a valid physical PDF page for " + filename + ".");
  }
}

function matchWork(current: Draft, match: MetadataCandidate, touched: ReadonlySet<EditableField>): Draft {
  const { work, reference } = match;
  const matchedTokens: AuthorToken[] = match.authorRefs?.length
    ? match.authorRefs.map((ref) => ({ name: ref.name, openLibraryId: ref.openLibraryId }))
    : work.authors.map((name) => ({ name }));
  return {
    ...current,
    title: touched.has("title") ? current.title : work.title || current.title,
    publicationYear: touched.has("publicationYear") || work.publicationYear == null ? current.publicationYear : String(work.publicationYear),
    authors: touched.has("authors") ? current.authors : matchedTokens.length ? matchedTokens : current.authors,
    translators: touched.has("translators") || !work.translators?.length ? current.translators : work.translators.map(name => ({name})),
    editors: touched.has("editors") || !work.editors?.length ? current.editors : work.editors.map(name => ({name})),
    tags: touched.has("tags") ? current.tags : work.tags.length ? work.tags : current.tags,
    introduction: touched.has("introduction") ? current.introduction : work.description || current.introduction,
    reference,
  };
}

// The admin catalogue has no ReaderWorkspace, but its nested editor pages
// need the same retention lifetime. Reuse an enclosing workspace when present.
export function WorkInfoEditor(props: ComponentProps<typeof WorkInfoEditorContent>) {
  const inherited = useContext(ReaderPreviewRetention);
  const { user } = useAuth();
  const local = useReaderPreviewCache(props.work.id, user?.id);
  return <ReaderPreviewRetention.Provider value={inherited ?? local}><WorkInfoEditorContent {...props} /></ReaderPreviewRetention.Provider>;
}

function WorkInfoEditorContent({
  work,
  active,
  newWork = false,
  createFromLibrary = false,
  onBack,
  onSaved,
  initialLibraryFile,
  discoverySource,
  onOpenReader,
}: {
  work: Work;
  active: boolean;
  newWork?: boolean;
  createFromLibrary?: boolean;
  onBack: () => void;
  onSaved: (coverUpdated: boolean) => Promise<void> | void;
  initialLibraryFile?: LibraryPdf;
  discoverySource?: { id: string; revision: number };
  onOpenReader?: () => void;
}) {
  const { snapshot, library } = usePersonalLibrary();
  const { user, scope } = useAuth();
  const canEditHosted = user?.role === "admin";
  const [workId, setWorkId] = useState(work.id);
  const currentWorkId = useRef(work.id);
  const createdLogical = useRef(false);
  const canEditMetadata = (canEditHosted || createFromLibrary) && !createdLogical.current;
  const [privateBase, setPrivateBase] = useState(() => snapshot.catalogue.find(entry => entry.catalogueWorkId === workId));
  const newPrivate = (entry: LibraryPdf): CatalogueFile => ({...entry, associationId: "", edition: {publisher: "", year: "", language: "", isbn: ""}, editionLabel: undefined, volumeIndex: undefined, partIndex: undefined, coverUrl: undefined, coverPdfPage: undefined, pageRange: {start: 1, end: null}});
  const [addedPrivate, setAddedPrivate] = useState<CatalogueFile[]>(() => initialLibraryFile && !privateBase?.files.some(entry => entry.fileId === initialLibraryFile.fileId) ? [discoverySource && !privateBase && "associationId" in initialLibraryFile ? initialLibraryFile as CatalogueFile : newPrivate(initialLibraryFile)] : []);
  const [removedPrivate, setRemovedPrivate] = useState<string[]>([]);
  const [privateEdits, setPrivateEdits] = useState(new Map<string, { draft: FileDraft; cover?: FileCoverDraft }>());
  const [privateEditor, setPrivateEditor] = useState<{ entry: CatalogueFile; key: string; draft: FileDraft; cover?: FileCoverDraft; dirty: boolean }>();
  const privateRows = [...(privateBase?.files ?? []).filter(entry => !removedPrivate.includes(entry.associationId)).map(entry => ({ entry, key: entry.associationId })), ...addedPrivate.map(entry => ({ entry, key: `new:${entry.fileId}` }))];
  const privateDirty = addedPrivate.length > 0 || removedPrivate.length > 0 || privateEdits.size > 0;
  const privateDraft = (entry: CatalogueFile): FileDraft => ({ title: entry.title ?? "", authors: entry.authors ?? [], translators: entry.translators ?? [], editors: entry.editors ?? [], introduction: entry.introduction ?? "", publisher: entry.edition.publisher, edition: entry.editionLabel ?? "", volumeIndex: String(entry.volumeIndex || ""), partIndex: String(entry.partIndex || ""), firstPage: String(entry.pageRange.start), endPage: entry.pageRange.end == null ? "" : String(entry.pageRange.end) });
  const originalAccount = useRef(scope);
  const { openLibraryCovers, openLibraryTags, googleMatches, lookupStatus, searchingOnline, searchOnline } = useEditorMetadataDiscovery(originalAccount.current, work.id, active, false);
  const ensureAccount = () => { requireAccountScope(originalAccount.current); };
  const [storedRenames, setStoredRenames] = useState(new Map<string, string>());
  const childBefore = useRef<{ draft?: FileDraft; cover?: FileCoverDraft; hadCover: boolean; name?: string } | undefined>(undefined);
  const version = useRef<string | null | undefined>(newWork ? null : work.metadata_version);
  const coverVersion = useRef(newWork ? null : work.cover_version);
  const uploadedNames = useRef(new Map<File, string>());
  const saveAdmission = useRef<{ lease: MutationLease; resources: MutationResource[] } | undefined>(undefined);
  const presentation = useRef(false);
  useLayoutEffect(() => { presentation.current = active; return () => { presentation.current = false; }; }, [active]);
  const [requiresReopen, setRequiresReopen] = useState(false);
  const [reviewSavedState, setReviewSavedState] = useState<ReviewSavedState>();
  const uploadedDetails = useRef(new Map<File, CatalogueFileDetails>());
  const [coverOrigin, setCoverOrigin] = useState(work.cover_pdf_file);
  const [fileUrls, setFileUrls] = useState(() => Object.fromEntries(Object.entries(work.files ?? {}).filter(([name]) => work.file_versions?.[name] !== null)));
  const [files, setFiles] = useState(() => Object.keys(fileUrls));
  const detailsVersion = useRef(work.file_details?.version ?? null);
  const [fileDetails, setFileDetails] = useState(work.file_details?.files ?? work.file_associations ?? []);
  const committedDetails = useRef(fileDetails);
  const [fileDrafts, setFileDrafts] = useState(new Map<FileKey, FileDraft>());
  const [fileCovers, setFileCovers] = useState(new Map<FileKey, FileCoverDraft>());
  const [activeFile, setActiveFile] = useState<{ key: FileKey; filename: string }>();
  const fileVersions = useRef(work.file_versions ?? {});
  const documentVersions = useRef<Record<string, string | null | undefined>>(work.file_document_versions ?? work.file_versions ?? {});
  const [removedAssociations, setRemovedAssociations] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<string>();
  const [armedRemoval, setArmedRemoval] = useState<string>();
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [savingUploads, setSavingUploads] = useState(false);
  const cancelledUploads = useRef(new Set<File>());
  const queuedUploads = useRef(new Set<File>());
  const [uploadActivity, setUploadActivity] = useState<{ id: string; controller: AbortController; phase: "uploading" | "checking" | "cancelling" }>();
  const [pendingNames, setPendingNames] = useState(new Map<File, string>());
  const uploadInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(() => makeDraft(work));
  const committedMetadata = useRef(JSON.stringify(metadataFields(draft)));
  const [chosen, setChosen] = useState<CoverCandidate>();
  const committedWorkCover = useRef<CoverCandidate | undefined>(undefined);
  const [edited, setEdited] = useState(false);
  const [libraryFiles, setLibraryFiles] = useState(false);
  const { saving, beginSaving, endSaving } = usePanelSubmission();
  const [error, setError] = useState("");
  const [personRole, setPersonRole] = useState<ContributorRole>("authors");
  const [activePicker, setActivePicker] = useState<"authors" | "tags" | null>(null);
  const touched = useRef(new Set<EditableField>());

  const workEndpoint = () => "/api/works/" + encodeURIComponent(currentWorkId.current);
  const removedFiles = [...new Set(fileDetails.map(entry => entry.filename))].filter(filename => {
    const details = fileDetails.filter(entry => entry.filename === filename);
    return details.length > 0 && details.every(entry => removedAssociations.includes(entry.id));
  });
  const visibleFiles = [...new Set([...files, ...fileDetails.map(file => file.filename)])].filter(filename => !removedFiles.includes(filename) && (!fileDetails.some(entry => entry.filename === filename) || fileDetails.some(entry => entry.filename === filename && !removedAssociations.includes(entry.id))));
  const showWorkPdfCover = fileDetails.filter(entry => !removedAssociations.includes(entry.id)).length + visibleFiles.filter(filename => !fileDetails.some(entry => entry.filename === filename)).length + pendingFiles.length + privateRows.length <= 1;
  const activeDetails = fileDetails.find(file => file.id === activeFile?.key);

  function recordHostedExtent(source: FileKey, total: number) {
    if (saving || !canEditHosted || !Number.isSafeInteger(total)) return;
    const detail = typeof source === "string" ? fileDetails.find(entry => entry.filename === source && !removedAssociations.includes(entry.id)) : undefined;
    if (typeof source === "string" && (!detail || detail.page_end != null)) return;
    const key = detail?.id ?? source;
    setFileDrafts(current => {
      if (current.has(key)) return current; // An explicit File Info draft owns its extent.
      const base = makeFileDraft(detail);
      const start = Number(base.firstPage);
      return total >= start ? new Map(current).set(key, { ...base, endPage: String(total) }) : current;
    });
  }
  function recordPrivateExtent(entry: CatalogueFile, key: string, total: number) {
    if (saving || entry.pageRange.end != null || !Number.isSafeInteger(total) || total < entry.pageRange.start) return;
    setPrivateEdits(current => current.has(key) ? current : new Map(current).set(key, { draft: { ...privateDraft(entry), endPage: String(total) } }));
  }

  function updateFile(key: FileKey, value: FileDraft) {
    setFileDrafts(current => new Map(current).set(key, value));
  }

  function fileSummary(detail: FileDraft) {
    const title = publicationPositionLabel(Number(detail.volumeIndex), Number(detail.partIndex));
    return readerFileSummary(title, detail.edition);
  }

  function removeFileButton(key: string, filename: string, remove?: () => void) {
    const armed = Boolean(remove) && armedRemoval === key;
    return <EditorRemovalButton label={filename} armed={armed} available={Boolean(remove)} disabled={saving}
      className={`catalogue-file-action catalogue-file-remove${!remove ? " catalogue-file-remove--locked" : ""}`}
      onBlurDisarm={() => setArmedRemoval(current => current === key ? undefined : current)}
      onEscapeDisarm={() => setArmedRemoval(undefined)} onArm={() => setArmedRemoval(key)}
      onConfirm={() => { setArmedRemoval(undefined); remove?.(); }} />;
  }

  const currentCover = work.cover_img_url
    ? { id: work.cover_img_url, source: work.cover_img_url, label: "Current cover" }
    : undefined;
  const workCoverSelection = !showWorkPdfCover && chosen?.hostedPdfPage ? undefined : chosen;
  const selectedPdf = !showWorkPdfCover ? undefined : workCoverSelection ? workCoverSelection.hostedPdfPage : coverOrigin && work.cover_pdf_page ? { file: coverOrigin, page: work.cover_pdf_page } : undefined;
  const selectedInWindow = selectedPdf && Number.isSafeInteger(selectedPdf.page) && selectedPdf.page > 0 && (typeof selectedPdf.file === "string" ? files.includes(selectedPdf.file) && !removedFiles.includes(selectedPdf.file) && Boolean(fileUrls[selectedPdf.file]) : pendingFiles.includes(selectedPdf.file) || uploadedNames.current.has(selectedPdf.file));
  const selected = selectedInWindow || (showWorkPdfCover && chosen?.pdfPage && privateRows.some(({entry}) => entry.sourceId === chosen.pdfPage?.sourceId && entry.path === chosen.pdfPage?.path)) ? undefined : workCoverSelection ?? currentCover;

  const observedMetadata = useRef(work.metadata_version);
  const observedDetails = useRef(work.file_details);
  useEffect(() => { if (!active) setArmedRemoval(undefined); }, [active]);
  useEffect(() => {
    if (observedMetadata.current === work.metadata_version) return;
    observedMetadata.current = work.metadata_version;
    if (saving || newWork || work.metadata_version === undefined || work.metadata_version === version.current ||
        JSON.stringify(metadataFields(draft)) !== committedMetadata.current) return;
    const next = makeDraft(work);
    version.current = work.metadata_version;
    committedMetadata.current = JSON.stringify(metadataFields(next));
    setDraft(next);
  }, [work, draft, saving, newWork]);
  useEffect(() => {
    if (observedDetails.current === work.file_details) return;
    observedDetails.current = work.file_details;
    if (saving || newWork || activeFile || fileDrafts.size || fileCovers.size || pendingFiles.length || removedAssociations.length || storedRenames.size || !work.file_details) return;
    detailsVersion.current = work.file_details.version;
    committedDetails.current = work.file_details.files;
    setFileDetails(work.file_details.files);
    fileVersions.current = work.file_versions ?? {};
    documentVersions.current = work.file_document_versions ?? work.file_versions ?? {};
    const urls = Object.fromEntries(Object.entries(work.files ?? {}).filter(([name]) => work.file_versions?.[name] !== null));
    setFileUrls(urls);
    setFiles(Object.keys(urls));
  }, [work, saving, newWork, activeFile, fileDrafts, fileCovers, pendingFiles, removedAssociations, storedRenames]);
  useEffect(() => {
    if (privateDirty || saving || privateEditor || libraryFiles) return;
    const latest = snapshot.catalogue.find(entry => entry.catalogueWorkId === workId);
    if (latest?.id !== privateBase?.id || latest?.revision !== privateBase?.revision) setPrivateBase(latest);
  }, [snapshot.catalogue, workId, privateDirty, saving, privateEditor, libraryFiles, privateBase]);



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

  function applyDirectoryGenreEdit(change: GenreEdit) {
    setDraft(current => ({ ...current, tags: applyGenreEdit(current.tags, change) }));
    const witness = change.metadataVersion;
    if (witness?.id !== currentWorkId.current || witness.before !== version.current) return;
    version.current = witness.after;
    const base = JSON.parse(committedMetadata.current) as ReturnType<typeof metadataFields>;
    committedMetadata.current = JSON.stringify({ ...base, tags: applyGenreEdit(base.tags, change) });
  }

  const genreDirectoryChanged = useEffectEvent(applyDirectoryGenreEdit);
  useEffect(() => listenForGenreEdits(scope, change => genreDirectoryChanged(change)), [scope]);

  function toggleTag(tag: string) {
    const normalized = tag.trim().toLowerCase();
    if (!normalized) return;
    const exists = draft.tags.some((entry) => entry.trim().toLowerCase() === normalized);
    const next = exists
      ? draft.tags.filter((entry) => entry.trim().toLowerCase() !== normalized)
      : [...draft.tags, tag.trim()];
    updateTags(next);
  }

  async function enrichSavedAuthors() {
    const refs = draft.authors.map(({ name, openLibraryId }) => ({ name, openLibraryId }));
    if (!refs.length) return;
    try { await enrichAuthorsAfterSave({ authors: refs }); } catch { /* Bibliographic names were already committed by Work Save. */ }
  }

  function writeWork<T>(url: string, options: RequestOptions) {
    return requestBody(url, workInfoWrite({ ...options, signal: originalAccount.current.signal }), async response => ({
      response, result: await readJsonSafe<T>(response),
    }));
  }

  async function checkSavedChanges() {
    if (!reviewSavedState || !isCurrentAccountScope(originalAccount.current) || !beginSaving()) return;
    try {
      const status = await reviewSavedState();
      if (!presentation.current || !isCurrentAccountScope(originalAccount.current)) return;
      if (status === "conflict") {
        setError("The saved state differs from this draft. Nothing was overwritten. Your draft is still open.");
        return;
      }
      setRequiresReopen(false);
      setReviewSavedState(undefined);
      setError(status === "saved" ? "The changes were saved. Save again to apply any remaining edits." : "No changes from that step were found. You can retry Save.");
    } catch {
      if (presentation.current && isCurrentAccountScope(originalAccount.current)) setError("Couldn’t check the saved changes. Your draft is still here.");
    } finally { endSaving(); }
  }

  async function readHostedWorkForReview() {
    const id = currentWorkId.current;
    const saved = await requestBody<Work | null>(workEndpoint(), { cache: "no-store", signal: originalAccount.current.signal }, async response => {
      if (!response.ok) throw new Error("Couldn’t read the saved Work.");
      return readJsonSafe<Work>(response);
    });
    if (saved?.id !== id || !saved.file_details || !saved.file_versions) throw new Error("Saved file details are unavailable.");
    return { ...saved, file_details: saved.file_details, file_versions: saved.file_versions };
  }

  async function saveFileUpdates(updates: (ReturnType<typeof fileUpdate> & { id: string })[], checkpoints: MutationCheckpoints) {
    if (!updates.length) return;
    const expectedVersion = detailsVersion.current;
    const baseline = committedDetails.current;
    const planned = new Map(updates.map(values => [values.id, values]));
    await checkpoints.stage<HostedFileSave>("file details", async () => {
      const { response, result } = await writeWork<{ version: string | null; files?: CatalogueFileDetails[]; fileVersions?: Record<string, string | null>; fileDocumentVersions?: Record<string, string>; error?: string }>(workEndpoint() + "/file-details", {
        method: "PUT",
        body: JSON.stringify({ expectedVersion, files: updates }),
      });
      if (!response.ok || !result?.files) throw mutationResponseError(response, result, "Couldn’t save File Info.", [400, 404, 409]);
      return { ...result, files: result.files };
    }, result => {
      detailsVersion.current = result.version;
      fileVersions.current = { ...fileVersions.current, ...result.fileVersions };
      documentVersions.current = { ...documentVersions.current, ...(result.fileDocumentVersions ?? result.fileVersions) };
      committedDetails.current = result.files;
      setFileDetails(result.files);
      setFileDrafts(current => {
        const next = new Map(current);
        for (const { id, ...values } of updates) if (sameDraft(next.get(id), values)) next.delete(id);
        return next;
      });
    }, () => invalidateQueries(originalAccount.current, "workMetadata"), { readSavedState: async () => {
      const saved = await readHostedWorkForReview();
      const { version, files } = saved.file_details;
      const before = new Map(baseline.map(file => [file.id, file]));
      if (files.length !== before.size || files.some(file => !before.has(file.id))) return { status: "conflict" };
      if (version === expectedVersion && files.every(file => before.get(file.id)?.association_version === file.association_version)) {
        return { status: "unchanged" };
      }
      if (files.some(file => {
        const update = planned.get(file.id);
        const prior = before.get(file.id)!;
        return update
          ? file.filename !== prior.filename || file.cover_revision !== prior.cover_revision || !matchesFileDraft(file, update)
          : file.association_version !== prior.association_version;
      })) return { status: "conflict" };
      return { status: "saved", value: { version, files, fileVersions: saved.file_versions, fileDocumentVersions: saved.file_document_versions } };
    } });
  }

  async function saveFileCover(key: FileKey, file: CatalogueFileDetails, cover: FileCoverDraft, checkpoints: MutationCheckpoints) {
    ensureAccount();
    const form = cover ? new FormData() : undefined;
    const submitted = cover ? await prepareJpegUpload(cover.image) : undefined;
    if (form && cover && submitted) {
      form.append("file", submitted);
      form.append("expectedRevision", file.cover_revision ?? "");
      if (cover.page !== undefined) form.append("pdfPage", String(cover.page));
    }
    const documentVersion = documentVersions.current[file.filename];
    await checkpoints.stage(`cover for ${file.filename}`, async () => {
      const { response, result } = await writeWork<{ revision: string | null; url: string | null; associationVersion?: string; status?: number; error?: string }>(workEndpoint() + "/file-details/" + file.id + "/cover", {
        method: cover ? "PUT" : "DELETE",
        body: form ?? JSON.stringify({ expectedRevision: file.cover_revision }),
      });
      if (!response.ok || result?.status !== 200) throw mutationResponseError(response, result, "Couldn’t save the cover for " + file.filename + ".", [400, 404, 409, 413]);
      return result;
    }, result => {
      committedDetails.current = committedDetails.current.map(entry => entry.id === file.id ? {
        ...entry, association_version: result.associationVersion, cover_revision: result.revision, cover_url: result.url, cover_pdf_page: cover?.page ?? null,
      } : entry);
      setFileDetails(committedDetails.current);
      setFileCovers(current => { const next = new Map(current); next.delete(file.id); next.delete(key); return next; });
    }, () => invalidateQueries(originalAccount.current, "workMetadata"), { readSavedState: async () => {
      const saved = await readHostedWorkForReview();
      const current = saved.file_details.files.find(entry => entry.id === file.id);
      if (!current || current.filename !== file.filename ||
          (saved.file_document_versions ?? saved.file_versions)[file.filename] !== documentVersion ||
          fileDetailsWithoutCover(current) !== fileDetailsWithoutCover(file)) return { status: "conflict" };
      if (current.association_version === file.association_version && current.cover_revision === file.cover_revision &&
          !(cover === null && !current.cover_revision && !current.cover_url && current.cover_pdf_page == null)) return { status: "unchanged" };
      const matches = submitted
        ? current.cover_revision && current.cover_url && (current.cover_pdf_page ?? null) === (cover?.page ?? null) &&
          await matchesSavedCover(current.cover_url, submitted, originalAccount.current.signal)
        : !current.cover_revision && !current.cover_url && current.cover_pdf_page == null;
      if (!matches) return { status: "conflict" };
      return { status: "saved", value: { status: 200, revision: current.cover_revision ?? null, url: current.cover_url ?? null, associationVersion: current.association_version } };
    } });
  }

  async function mutateStoredFile(file: CatalogueFileDetails, checkpoints: MutationCheckpoints, filename?: string) {
    const baseline = committedDetails.current;
    const expectedDetailsVersion = detailsVersion.current;
    const expectedFileVersion = fileVersions.current[file.filename] ?? null;
    await checkpoints.stage<HostedFileSave>(filename ? `rename ${file.filename}` : `detach ${file.filename}`, async () => {
      const { response, result } = await writeWork<{ success?: boolean; version: string | null; files?: CatalogueFileDetails[]; fileVersions?: Record<string, string | null>; fileDocumentVersions?: Record<string, string>; fileUrls?: Record<string, string>; error?: string }>(workEndpoint() + "/file-details/" + file.id, {
        method: filename === undefined ? "DELETE" : "PATCH",
        body: JSON.stringify({ expectedWitness: file.association_version, expectedVersion: expectedFileVersion, expectedDetailsVersion, filename }),
      });
      if (!response.ok || !result?.success || !result.files) throw mutationResponseError(response, result, "Couldn’t modify " + file.filename + ".", [400, 404, 409]);
      return { ...result, files: result.files };
    }, result => {
      detailsVersion.current = result.version;
      fileVersions.current = result.fileVersions ?? {};
      documentVersions.current = result.fileDocumentVersions ?? fileVersions.current;
      committedDetails.current = result.files;
      setFileDetails(result.files);
      setFiles(Object.keys(fileVersions.current).filter(name => Boolean(fileVersions.current[name])));
      setFileUrls(current => result.fileUrls ?? Object.fromEntries(Object.entries(fileVersions.current).filter(([, value]) => Boolean(value)).map(([name]) => [name, current[name] ?? `/files/${encodeURIComponent(name)}`])));
      if (filename && filename !== file.filename) {
        setCoverOrigin(current => current === file.filename ? filename : current);
        setChosen(current => current?.hostedPdfPage?.file === file.filename ? { ...current, hostedPdfPage: { file: filename, page: current.hostedPdfPage.page } } : current);
        for (const [pending, name] of uploadedNames.current) if (name === file.filename) uploadedNames.current.set(pending, filename);
        setActiveFile(current => current && ({ ...current, filename }));
        setRenaming(undefined);
        setStoredRenames(previous => {
          const next = new Map(previous);
          if (next.get(file.filename) === filename) next.delete(file.filename);
          return next;
        });
      } else {
        setRemovedAssociations(current => current.filter(id => id !== file.id));
      }
    }, () => invalidateQueries(originalAccount.current, "workMetadata"), { readSavedState: async () => {
      const saved = await readHostedWorkForReview();
      const { files, version } = saved.file_details;
      const before = new Map(baseline.map(entry => [entry.id, entry]));
      if (files.some(entry => !before.has(entry.id))) return { status: "conflict" };
      const current = files.find(entry => entry.id === file.id);
      if (files.length === baseline.length && version === expectedDetailsVersion &&
          files.every(entry => before.get(entry.id)?.association_version === entry.association_version) &&
          (saved.file_versions[file.filename] ?? null) === expectedFileVersion) return { status: "unchanged" };
      if (files.some(entry => entry.id !== file.id && before.get(entry.id)?.association_version !== entry.association_version)) return { status: "conflict" };
      if (filename === undefined ? current || files.length !== baseline.length - 1 :
          !current || current.filename !== filename || files.length !== baseline.length ||
          JSON.stringify(fileUpdate(makeFileDraft(current), filename)) !== JSON.stringify(fileUpdate(makeFileDraft(file), file.filename)) ||
          current.cover_revision !== file.cover_revision) return { status: "conflict" };
      return { status: "saved", value: { files, version, fileVersions: saved.file_versions, fileDocumentVersions: saved.file_document_versions, fileUrls: saved.files } };
    } });
  }

  function discardHostedChild() {
    if (activeFile && childBefore.current) {
      const key = activeFile.key, before = childBefore.current;
      setFileDrafts(current => { const next = new Map(current); if (before.draft) next.set(key, before.draft); else next.delete(key); return next; });
      setFileCovers(current => { const next = new Map(current); if (before.hadCover) next.set(key, before.cover!); else next.delete(key); return next; });
      if (key instanceof File) setPendingNames(current => { const next = new Map(current); if (before.name !== undefined) next.set(key, before.name); else next.delete(key); return next; });
    }
    childBefore.current = undefined; setActiveFile(undefined); setRenaming(undefined); setError("");
  }
  function saveActiveFile() {
    if (!activeFile || saving || !canEditHosted) return;
    const { key, filename } = activeFile;
    try {
      const detail = fileDrafts.get(key);
      if (detail) fileUpdate(detail, filename);
      const cover = fileCovers.get(key);
      if (cover !== undefined) checkFileCover(cover, filename);
      if (key instanceof File) {
        const name = customUploadName(key, pendingNames.get(key));
        if (name) setPendingNames(current => new Map(current).set(key, name));
      } else if (renaming !== undefined) {
        const name = renaming.trim(); const next = /\.pdf$/i.test(name) ? name : name + ".pdf";
        if (!name || next.startsWith(".") || /[/\\\p{Cc}]/u.test(next) || new TextEncoder().encode(next).length > 240) throw new Error("Enter a valid PDF filename.");
        setStoredRenames(current => { const map = new Map(current); if (next === filename) map.delete(filename); else map.set(filename, next); return map; });
      }
      childBefore.current = undefined; setActiveFile(undefined); setRenaming(undefined); setEdited(true); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t save File Info."); }
  }

  async function commitPrivate(checkpoints: MutationCheckpoints) {
    const current = privateBase;
    ensureAccount();
    const latest = library.getSnapshot().catalogue.find(entry => entry.catalogueWorkId === currentWorkId.current);
    if (latest?.id !== current?.id || latest?.revision !== current?.revision) throw new Error("Library associations changed. Reopen Work Info.");
    for (const id of removedPrivate) {
      const entry = current?.files.find(file => file.associationId === id);
      const reading = library.getSnapshot().preferences.reading;
      if (entry && current && (reading[libraryAssociationKey(current.id, id)]?.quotes?.length || reading[itemKey(entry.sourceId, entry.path)]?.quotes?.length)) throw new Error("Import local quotes before removing this file association.");
    }
    if (addedPrivate.length) {
      let changes = privateEdits;
      const logicalId = currentWorkId.current;
      const fileIds = addedPrivate.map(entry => entry.fileId);
      const source = addedPrivate.some(entry => entry.fileId === initialLibraryFile?.fileId) ? discoverySource : undefined;
      const before = current?.files ?? (source ? library.getSnapshot().catalogue.find(entry => entry.id === source.id)?.files : undefined) ?? [];
      const catalogueWork = await checkpoints.stage("Library file attachment",
        () => privateWrite(`/api/personal-catalogue/logical-works/${encodeURIComponent(logicalId)}/files`, logicalId, {
          method: "POST", body: JSON.stringify({ fileIds, source, expectedRevision: current?.revision ?? null }),
        }, "logical"),
        saved => { changes = adoptPrivate(saved); }, () => invalidateQueries(originalAccount.current, "workMetadata"), { readSavedState: async () => {
          if (current) return readPersonalWorkReview(current.id, current.revision, saved => saved.catalogueWorkId === logicalId && exactFileAttachment(saved, before, fileIds));
          const works = await readPersonalCatalogueForReview();
          const saved = works.find(entry => entry.catalogueWorkId === logicalId);
          if (!saved) {
            const original = source ? works.find(entry => entry.id === source.id) : undefined;
            return { status: !source || original?.revision === source.revision ? "unchanged" : "conflict" };
          }
          acknowledgedCatalogueWork({ catalogueWork: saved }, logicalId, "logical");
          const expectedRevision = source ? source.revision + 1 + (fileIds.some(id => !before.some(file => file.fileId === id)) ? 1 : 0) : 3;
          return saved.revision === expectedRevision && (!source || source.id === saved.id) && exactFileAttachment(saved, before, fileIds)
            ? { status: "saved", value: saved } : { status: "conflict" };
        } });
      await commitPrivateEdits(catalogueWork, changes, checkpoints);
    } else if (current) await commitPrivateEdits(current, privateEdits, checkpoints);
  }
  function adoptWorkId(id: string) {
    const before = currentWorkId.current;
    currentWorkId.current = id;
    setWorkId(id);
    const admission = saveAdmission.current;
    if (admission && id !== before) {
      const resources = admission.resources.map(resource => resource.id === before ? { ...resource, id } : resource);
      if (!admission.lease.replace(resources)) throw new Error("The saved Work is busy. Reopen Work Info before continuing.");
      admission.resources = resources;
    }
  }
  function adoptPrivate(current: CatalogueWork) {
    ensureAccount(); setPrivateBase(current);
    const rekeyed = new Map(privateEdits);
    for (const entry of addedPrivate) {
      const key = `new:${entry.fileId}`;
      const linked = current.files.find(file => file.fileId === entry.fileId);
      if (!linked) throw new Error("Saved file association not found. Reopen Work Info.");
      const change = rekeyed.get(key);
      rekeyed.delete(key);
      if (change) rekeyed.set(linked.associationId, change);
    }
    setAddedPrivate([]); setPrivateEdits(rekeyed);
    const admission = saveAdmission.current;
    if (admission) {
      const next = [...admission.resources];
      for (const resource of membershipResources(current.id, current.catalogueWorkId)) {
        if (!next.some(value => value.domain === resource.domain && value.id === resource.id)) next.push(resource);
      }
      if (!admission.lease.replace(next)) {
        library.updateCatalogue([current]);
        throw new Error("The new Library membership is busy. Reopen Work Info before continuing.");
      }
      admission.resources = next;
    }
    library.updateCatalogue([current]);
    return rekeyed;
  }
  async function commitPrivateEdits(base: CatalogueWork, changes: Map<string, { draft: FileDraft; cover?: FileCoverDraft }>, checkpoints: MutationCheckpoints) {
    let current = base;
    for (const [id, change] of changes) {
      if (removedPrivate.includes(id)) continue;
      ensureAccount();
      const values = fileUpdate(change.draft, id);
      const entry = current.files.find(file => file.associationId === id);
      if (!entry) throw new Error("Saved Library file association not found.");
      const publisher = canEditHosted && values.publisher !== entry.edition.publisher ? values.publisher : undefined;
      const intent = { revision: current.revision, title: values.title, authors: values.authors, translators: values.translators, editors: values.editors, introduction: values.introduction, publisher, firstPage: values.page_start, endPage: values.page_end, volumeIndex: values.volume_index, partIndex: values.part_index ?? null, editionLabel: values.edition ?? undefined, clearCover: change.cover === null, coverPage: change.cover?.page };
      const metadata = JSON.stringify(intent);
      const image = change.cover ? await prepareJpegUpload(change.cover.image) : undefined;
      let body: string | FormData = metadata;
      if (image) {
        body = new FormData();
        body.append("metadata", metadata);
        body.append("file", image);
      }
      ensureAccount();
      const workId = current.id;
      current = await checkpoints.stage("Library File Info", () => privateWrite(`/api/personal-catalogue/works/${workId}/files/${id}`, workId, { method: "PUT", body }), saved => {
        setPrivateBase(saved); setPrivateEdits(previous => { const next = new Map(previous); next.delete(id); return next; }); library.updateCatalogue([saved]);
      }, () => invalidateQueries(originalAccount.current, "workMetadata"), { readSavedState: () => readPersonalWorkReview(workId, intent.revision, async saved => {
        const stored = saved.files.find(file => file.associationId === id);
        return Boolean(stored && await matchesPrivateFile(stored, entry, intent, originalAccount.current.signal, image));
      }) });
    }
    for (const id of removedPrivate) {
      const { id: workId, revision, files } = current;
      current = await checkpoints.stage("Library file detachment", () => privateWrite(`/api/personal-catalogue/works/${workId}/files/${id}`, workId, { method: "DELETE", body: JSON.stringify({ revision }) }), saved => {
        setPrivateBase(saved); setRemovedPrivate(previous => previous.filter(value => value !== id)); setPrivateEdits(previous => { const next = new Map(previous); next.delete(id); return next; }); library.updateCatalogue([saved]);
      }, () => invalidateQueries(originalAccount.current, "workMetadata"), { readSavedState: () => readPersonalWorkReview(workId, revision, saved => exactFileDetachment(saved, files, id)) });
    }
  }

  function adoptHostedUpload(file: File, result: HostedUploadAcknowledgement) {
    const filename = result.filename;
    uploadedNames.current.set(file, filename);
    const detail = committedDetails.current.find(entry => entry.id === result.associationId) ?? { id: result.associationId, association_version: result.associationVersion, filename, page_start: 1, page_end: null, volume_index: null, edition: null, cover_pdf_page: null, cover_url: null, cover_revision: null };
    uploadedDetails.current.set(file, detail);
    committedDetails.current = [...committedDetails.current.filter(entry => entry.id !== detail.id), detail];
    setFileDetails(committedDetails.current);
    const fileDraft = fileDrafts.get(file);
    if (fileDraft) setFileDrafts(current => { const next = new Map(current).set(detail.id, fileDraft); next.delete(file); return next; });
    const fileCover = fileCovers.get(file);
    if (fileCover !== undefined) setFileCovers(current => { const next = new Map(current).set(detail.id, fileCover); next.delete(file); return next; });
    setFileUrls((current) => ({ ...current, [filename]: result.documentUrl ?? `/files/${encodeURIComponent(filename)}` }));
    fileVersions.current = { ...fileVersions.current, [filename]: result.version ?? null };
    documentVersions.current = { ...documentVersions.current, [filename]: result.documentVersion ?? result.version ?? null };
    setFiles((current) => current.includes(filename) ? current : [...current, filename]);
    setPendingFiles((current) => current.filter((entry) => entry !== file));
    setPendingNames(current => { const next = new Map(current); next.delete(file); return next; });
  }

  function discardPendingFile(file: File) {
    setPendingFiles(current => current.filter(entry => entry !== file));
    setFileDrafts(current => { const next = new Map(current); next.delete(file); return next; });
    setFileCovers(current => { const next = new Map(current); next.delete(file); return next; });
    setPendingNames(current => { const next = new Map(current); next.delete(file); return next; });
    setChosen(current => current?.hostedPdfPage?.file === file ? undefined : current);
    setEdited(true);
  }

  function cancelQueuedUpload(file: File) {
    if (!queuedUploads.current.delete(file)) return;
    cancelledUploads.current.add(file);
    discardPendingFile(file);
  }

  function cancelActiveUpload() {
    if (!uploadActivity || uploadActivity.controller.signal.aborted) return;
    uploadActivity.controller.abort();
    setUploadActivity(current => current?.controller === uploadActivity.controller ? { ...current, phase: "cancelling" } : current);
  }

  async function recoverUpload(abandonId?: string) {
    const account = originalAccount.current;
    if (!canEditHosted || saving || !isCurrentAccountScope(account) || !beginSaving()) return;
    const upload = restoreHostedUploadAdmission(account, currentWorkId.current);
    if (abandonId && upload?.id !== abandonId) {
      endSaving();
      setError("The earlier upload changed. Review its current status before abandoning recovery.");
      return;
    }
    const recovery = upload && admitRecoverableMutation(account, hostedUploadReceipt(upload.id), [hostedFiles(currentWorkId.current)]);
    if (!upload || !recovery) { endSaving(); setError("The earlier upload is already being processed. Try again when it finishes."); return; }
    let terminal = false;
    const controller = new AbortController();
    setError("");
    try {
      if (abandonId) {
        terminal = true;
        releaseHostedUpload(account, currentWorkId.current, upload.id);
        setRequiresReopen(true);
        setError("Upload recovery abandoned. Reopen Work Info to review saved files.");
        return;
      }
      setUploadActivity({ id: upload.id, controller, phase: upload.file ? "uploading" : "checking" });
      if (upload.file) {
        const result = await executeHostedUpload(account, currentWorkId.current, upload, controller.signal);
        terminal = true;
        releaseHostedUpload(account, currentWorkId.current, upload.id);
        if (!presentation.current || !isCurrentAccountScope(account)) return;
        // In the initiating editor, the original File and its authored edits
        // are retained. A different editor must seed itself from fresh data.
        if (pendingFiles.includes(upload.file)) {
          adoptHostedUpload(upload.file, result);
          setEdited(true);
        } else {
          setRequiresReopen(true);
          setError("Upload recovered. Reopen Work Info to review the committed file.");
        }
      } else if (await checkHostedUploadReceipt(account, upload.id, true, controller.signal)) {
        terminal = true;
        releaseHostedUpload(account, currentWorkId.current, upload.id);
        if (!presentation.current || !isCurrentAccountScope(account)) return;
        setRequiresReopen(true);
        setError("Upload was committed. Reopen Work Info to review the saved files.");
      } else if (presentation.current && isCurrentAccountScope(account)) {
        setError("No receipt is available yet. The upload may still have committed. Check again, or abandon recovery and review the saved files.");
      }
    } catch (error) {
      // Rejection of a replay does not disprove commitment of the first
      // request. Only a matching receipt or explicit abandonment releases it.
      if (error instanceof HostedUploadSuperseded) terminal = true;
      else if (error instanceof MutationRejectedError && !controller.signal.aborted) {
        try { terminal = await checkHostedUploadReceipt(account, upload.id, false, controller.signal); } catch { /* Keep unresolved. */ }
      }
      if (controller.signal.aborted && isCurrentAccountScope(account)) {
        stopHostedUploadReplay(account, currentWorkId.current, upload.id);
        if (upload.file) discardPendingFile(upload.file);
      }
      if (terminal) releaseHostedUpload(account, currentWorkId.current, upload.id);
      if (presentation.current && isCurrentAccountScope(account)) {
        if (terminal) setRequiresReopen(true);
        setError(terminal ? "The upload was committed, but its current file needs review. Reopen Work Info." : controller.signal.aborted ? (upload.file ? "Upload cancelled locally. Check whether the server saved the file." : "Receipt check cancelled. The upload outcome remains unconfirmed.") : `${error instanceof Error ? error.message : "Couldn’t recover upload."} The earlier outcome remains unconfirmed.`);
      }
    } finally {
      setUploadActivity(undefined);
      recovery.finish(terminal);
      try { invalidateQueries(account, "workMetadata"); }
      catch { if (presentation.current) setError("Couldn’t refresh the Work. Reopen Work Info to review saved files."); }
      finally { endSaving(); }
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !isCurrentAccountScope(originalAccount.current)) return;
    if (restoreHostedUploadAdmission(originalAccount.current, currentWorkId.current)) { await recoverUpload(); return; }
    if (requiresReopen) {
      if (reviewSavedState) await checkSavedChanges();
      else setError(current => current || "Review the saved Work before retrying. Your draft is still here.");
      return;
    }
    if (!draft.title.trim()) { setError("Enter a title."); return; }
    if (!event.currentTarget.reportValidity()) return;
    if (createFromLibrary && !privateRows.length) { setError("Choose at least one library PDF."); return; }
    if (privateDirty && !snapshot.catalogueReady) { setError(snapshot.catalogueError || "Library files are still loading. Try Save again shortly."); return; }
    if (!newWork && !edited && !fileDrafts.size && !fileCovers.size && !privateDirty && !storedRenames.size) {
      setError("No changes to save."); return;
    }
    if (!beginSaving()) return;
    const resources: MutationResource[] = [];
    const creating = createFromLibrary && !createdLogical.current;
    const metadataDirty = !createFromLibrary && (newWork && version.current == null || JSON.stringify(metadataFields(draft)) !== committedMetadata.current);
    if (creating || (canEditHosted && metadataDirty)) resources.push(workBibliography(currentWorkId.current));
    // Hosted file details share an inventory version; a Work cover can depend
    // on a hosted filename, so include it in the same consistency domain.
    if (creating || (canEditHosted && (newWork || storedRenames.size || pendingFiles.length || fileDrafts.size || fileCovers.size || removedAssociations.length || (workCoverSelection && workCoverSelection !== committedWorkCover.current)))) resources.push(hostedFiles(currentWorkId.current));
    if (creating || privateDirty) {
      resources.push(...membershipResources(privateBase?.id, currentWorkId.current));
      if (discoverySource) resources.push(...membershipResources(discoverySource.id));
    }
    const lease = resources.length ? admitMutation(originalAccount.current, resources) : undefined;
    if (resources.length && !lease) { endSaving(); setError("Another change to this Work or its files is in progress."); return; }
    saveAdmission.current = lease ? { lease, resources } : undefined;
    cancelledUploads.current = new Set();
    queuedUploads.current = new Set(pendingFiles);
    setSavingUploads(pendingFiles.length > 0);
    setError("");
    const requireSession = ensureAccount;
    const checkpoints = new MutationCheckpoints(originalAccount.current);
    let savedBibliography = false;
    try {
      ensureAccount(); requireSession();
      for (const [key, change] of privateEdits) { fileUpdate(change.draft, key); if (change.cover !== undefined) checkFileCover(change.cover, key); }
      for (const [key, value] of fileDrafts) if (!removedAssociations.includes(String(key))) { fileUpdate(value, typeof key === "string" ? key : key.name); const cover = fileCovers.get(key); if (cover !== undefined) checkFileCover(cover, typeof key === "string" ? key : key.name); }
      for (const file of pendingFiles) customUploadName(file, pendingNames.get(file));
      let privateCommitted = false;
      if (createFromLibrary && !createdLogical.current) {
        if (!addedPrivate.length) throw new Error("Choose at least one library PDF.");
        const cover = chosen?.source;
        const input = { requestId: work.id, fileIds: addedPrivate.map(entry => entry.fileId), source: addedPrivate.some(entry => entry.fileId === initialLibraryFile?.fileId) ? discoverySource : undefined, work: {
          title: draft.title.trim(), publicationYear: parsePublicationYear(draft.publicationYear), authors: draft.authors.map(author => author.name), translators: draft.translators.map(author => author.name), editors: draft.editors.map(author => author.name), tags: draft.tags, description: draft.introduction,
          coverUrl: typeof cover === "string" ? cover : undefined,
        }};
        const metadata = JSON.stringify(input);
        let body: string | FormData = metadata;
        if (cover instanceof File) {
          body = new FormData();
          body.append("metadata", metadata);
          body.append("file", await prepareJpegUpload(cover));
        }
        ensureAccount();
        let changes = privateEdits;
        const catalogueWork = await checkpoints.stage("logical Work creation", async () => {
          const { response, result } = await writeWork<{ requestId?: string; catalogueWork: CatalogueWork }>("/api/personal-catalogue/logical-works", { method: "POST", body });
          if (!response.ok) throw mutationResponseError(response, result, "Couldn’t create Work Info.", [400, 404, 409]);
          const id = result?.catalogueWork?.catalogueWorkId;
          if (result?.requestId !== input.requestId || typeof id !== "string" || !id) throw new Error("Work creation acknowledgement is incomplete.");
          return acknowledgedCatalogueWork(result, id, "logical");
        }, saved => {
          savedBibliography = true;
          createdLogical.current = true;
          adoptWorkId(saved.catalogueWorkId!);
          changes = adoptPrivate(saved);
        }, () => invalidateQueries(originalAccount.current, "workBibliography"), { replaySafe: true });
        await commitPrivateEdits(catalogueWork, changes, checkpoints); privateCommitted = true;
      }
      if (!canEditHosted) {
        if (privateDirty && !privateCommitted) await commitPrivate(checkpoints);
        ensureAccount();
        invalidateQueries(originalAccount.current, "workMetadata"); if (presentation.current) await onSaved(false); return;
      }
      const customNames = new Map<File, string>();
      for (const file of pendingFiles) {
        const filename = customUploadName(file, pendingNames.get(file));
        if (filename) customNames.set(file, filename);
      }
      const storedFor = (key: FileKey) => typeof key === "string" ? fileDetails.find(file => file.id === key) : uploadedDetails.current.get(key);
      const included = (key: FileKey) => typeof key === "string" ? !removedAssociations.includes(key) && visibleFiles.includes(storedFor(key)?.filename ?? "") : pendingFiles.includes(key);
      const filenameFor = (key: FileKey) => typeof key === "string" ? storedFor(key)?.filename ?? key : customNames.get(key) ?? key.name;
      const updates = [...fileDrafts].filter(([key]) => included(key))
        .map(([key, value]) => ({ key, ...fileUpdate(value, filenameFor(key)) }));
      const coverUpdates = [...fileCovers].filter(([key]) => included(key));
      for (const [key, cover] of coverUpdates) {
        checkFileCover(cover, filenameFor(key));
      }
      if (!createFromLibrary && (newWork && version.current == null || JSON.stringify(metadataFields(draft)) !== committedMetadata.current)) {
        const expectedVersion = version.current;
        if (expectedVersion === undefined) throw new Error("Work metadata version is unavailable. Reopen Work Info before saving.");
        const publicationYear = parsePublicationYear(draft.publicationYear);
        await checkpoints.stage("Work bibliography", async () => {
          const creatingHosted = newWork && expectedVersion === null;
          const metadata = {
            title: draft.title.trim(),
            publication_year: publicationYear,
            goodreads_id: work.goodreads_id ?? null,
            amazon_asin: work.amazon_asin ?? null,
            introduction: draft.introduction,
            authors: draft.authors.map((author) => author.name),
            translators: draft.translators.map(author => author.name), editors: draft.editors.map(author => author.name),
            tags: draft.tags.map((value) => value.trim()).filter(Boolean),
          };
          const { response, result: metadataData } = await writeWork<{ metadata?: { id?: string }; version?: string; error?: string }>(
            creatingHosted ? "/api/admin/catalogue" : workEndpoint() + "/metadata",
            { method: creatingHosted ? "POST" : "PUT", body: JSON.stringify(creatingHosted
              ? { requestId: work.id, work: metadata }
              : { expectedVersion, id: currentWorkId.current, ...metadata }) },
          );
          const id = metadataData?.metadata?.id;
          if (!response.ok || !metadataData?.version || typeof id !== "string" || !id || (!creatingHosted && id !== currentWorkId.current)) {
            throw mutationResponseError(response, metadataData, "Couldn’t save Work Info.", [400, 404, 409]);
          }
          return { id, version: metadataData.version };
        }, metadataData => {
          savedBibliography = true;
          adoptWorkId(metadataData.id);
          version.current = metadataData.version;
          committedMetadata.current = JSON.stringify(metadataFields(draft));
        }, () => invalidateQueries(originalAccount.current, "workBibliography"), { replaySafe: true });
      }
      if (privateDirty && !privateCommitted) await commitPrivate(checkpoints);
      // Renames are admitted only by the parent Save. Association identity stays stable.
      for (const [filename, name] of storedRenames) {
        const detail = committedDetails.current.find(entry => entry.filename === filename && !removedAssociations.includes(entry.id));
        if (detail) await mutateStoredFile(detail, checkpoints, name);
      }
      // Persist additions before removals. Only the uncertain upload stage
      // retains recovery admission; earlier acknowledged stages are not replayed.
      for (const file of pendingFiles) {
        if (!queuedUploads.current.delete(file)) continue;
        requireSession();
        const controller = new AbortController();
        await checkpoints.stage(`upload ${file.name}`, async () => {
          const upload = retainHostedUpload(originalAccount.current, currentWorkId.current, file, customNames.get(file));
          setUploadActivity({ id: upload.id, controller, phase: "uploading" });
          try {
            const result = await executeHostedUpload(originalAccount.current, currentWorkId.current, upload, controller.signal);
            releaseHostedUpload(originalAccount.current, currentWorkId.current, upload.id);
            return result;
          } catch (error) {
            if (error instanceof MutationRejectedError || error instanceof HostedUploadSuperseded) {
              releaseHostedUpload(originalAccount.current, currentWorkId.current, upload.id);
              if (error instanceof HostedUploadSuperseded && presentation.current && isCurrentAccountScope(originalAccount.current)) setRequiresReopen(true);
            } else if (isCurrentAccountScope(originalAccount.current)) {
              if (controller.signal.aborted) {
                stopHostedUploadReplay(originalAccount.current, currentWorkId.current, upload.id);
                discardPendingFile(file);
              }
              if (!lease?.retainRecovery(hostedUploadReceipt(upload.id), [hostedFiles(currentWorkId.current)])) restoreHostedUploadAdmission(originalAccount.current, currentWorkId.current);
            }
            if (controller.signal.aborted) throw new Error("Upload cancelled locally. Check whether the server saved the file.");
            throw error;
          } finally {
            setUploadActivity(undefined);
          }
        }, result => adoptHostedUpload(file, result), () => invalidateQueries(originalAccount.current, "workMetadata"));
      }
      setSavingUploads(false);
      await saveFileUpdates(updates.filter(({key}) => !(key instanceof File && cancelledUploads.current.has(key))).map(({ key, ...values }) => {
        const file = storedFor(key);
        if (!file) throw new Error("Couldn’t find the file for these details.");
        return { ...values, id: file.id };
      }), checkpoints);
      for (const [key, cover] of coverUpdates) {
        if (key instanceof File && cancelledUploads.current.has(key)) continue;
        const original = storedFor(key);
        const file = committedDetails.current.find(entry => entry.id === original?.id) ?? original;
        if (!file) throw new Error("Couldn’t find the file for this cover.");
        await saveFileCover(key, file, cover, checkpoints);
      }
      // Each completed mutation supplies fresh association witnesses for this save.
      for (const id of removedAssociations) {
        requireSession();
        const latest = committedDetails.current.find(entry => entry.id === id);
        if (!latest) throw new Error("File association changed. Reopen Work Info.");
        await mutateStoredFile(latest, checkpoints);
      }
      const coverSource = workCoverSelection?.hostedPdfPage?.file;
      const retainedWorkCover = coverSource instanceof File && cancelledUploads.current.has(coverSource) ? undefined : workCoverSelection;
      if (retainedWorkCover && retainedWorkCover !== committedWorkCover.current && !createFromLibrary) {
        const chosen = retainedWorkCover;
        requireSession();
        if (coverVersion.current === undefined) {
          setRequiresReopen(true);
          throw new Error("Reopen Work Info to review the current cover before replacing it.");
        }
        const expectedVersion = coverVersion.current;
        const coverEndpoint = workEndpoint() + "/cover";
        const submitted = chosen.source instanceof File
          ? await prepareJpegUpload(chosen.source)
          : await requestBody(coverEndpoint + "/prepare", workInfoWrite({
            method: "POST", body: JSON.stringify({ url: chosen.source }), signal: originalAccount.current.signal,
          }), async response => {
            if (!response.ok) {
              const failure = await readJsonSafe<{ error?: string }>(response);
              throw new Error(failure?.error ?? "Couldn’t prepare cover image.");
            }
            const image = await response.blob();
            if (!image.size || !/^image\/(?:jpeg|png|webp)$/.test(image.type)) throw new Error("Couldn’t prepare cover image.");
            return image;
          });
        const body = new FormData();
        body.append("file", submitted);
        body.append("expectedVersion", expectedVersion ?? "");
        let origin: { filename: string; page: number } | undefined;
        if (chosen.hostedPdfPage) {
          const source = chosen.hostedPdfPage.file;
          const filename = typeof source === "string" ? storedRenames.get(source) ?? source : uploadedNames.current.get(source);
          if (filename && !removedFiles.includes(filename)) {
            origin = { filename, page: chosen.hostedPdfPage.page };
            body.append("pdfFile", origin.filename);
            body.append("pdfPage", String(origin.page));
          }
        }
        await checkpoints.stage("Work cover", async () => {
          const { response, result: coverData } = await writeWork<{ success?: boolean; version?: string | null; error?: string }>(coverEndpoint, { method: "POST", body });
          if (!response.ok || !coverData?.success || typeof coverData.version !== "string") {
            if (response.status === 409 && presentation.current && isCurrentAccountScope(originalAccount.current)) setRequiresReopen(true);
            throw mutationResponseError(response, coverData, "Couldn’t save cover.", [400, 404, 409, 413, 415]);
          }
          return coverData.version;
        }, savedVersion => { coverVersion.current = savedVersion; committedWorkCover.current = chosen; }, () => invalidateQueries(originalAccount.current, "workMetadata"), {
          readSavedState: async () => {
            const saved = await readHostedWorkForReview();
            const version = saved.cover_version;
            if (version === expectedVersion) return { status: "unchanged" };
            if (!version || (saved.cover_pdf_file ?? null) !== (origin?.filename ?? null) ||
                (saved.cover_pdf_page ?? null) !== (origin?.page ?? null) ||
                !await matchesSavedCover(coverEndpoint + "/" + version, submitted, originalAccount.current.signal)) return { status: "conflict" };
            return { status: "saved", value: version };
          },
        });
      }

      ensureAccount();
      invalidateQueries(originalAccount.current, "workMetadata");
      requireSession();
      if (presentation.current) await onSaved(Boolean(retainedWorkCover));
    } catch (cause) {
      if (isCurrentAccountScope(originalAccount.current) && presentation.current) {
        if (checkpoints.requiresReview && !pendingHostedUpload(originalAccount.current, currentWorkId.current)) {
          setRequiresReopen(true);
          setReviewSavedState(() => checkpoints.reviewSavedState);
        }
        setError(checkpoints.issue(cause, "Couldn’t save Work Info."));
      }
    } finally {
      queuedUploads.current.clear();
      setSavingUploads(false);
      setUploadActivity(undefined);
      saveAdmission.current = undefined;
      lease?.release();
      endSaving();
      if (savedBibliography && isCurrentAccountScope(originalAccount.current)) void enrichSavedAuthors();
    }
  }

  if (libraryFiles) return <CatalogueLibraryFiles excluded={new Set(privateRows.map(({entry}) => entry.fileId))} onStage={entries => {
    const restored = new Set((privateBase?.files ?? []).filter(file => entries.some(entry => entry.fileId === file.fileId)).map(file => file.associationId));
    setRemovedPrivate(current => current.filter(id => !restored.has(id)));
    setAddedPrivate(current => [...current, ...entries.filter(entry => !privateRows.some(row => row.entry.fileId === entry.fileId) && !privateBase?.files.some(file => file.fileId === entry.fileId)).map(newPrivate)]);
    setLibraryFiles(false);
  }} onBack={() => setLibraryFiles(false)} />;

  if (privateEditor) {
    const {entry, key, draft, cover, dirty} = privateEditor;
    return <FileInfoEditor filename={entry.path.split("/").at(-1) ?? entry.path} draft={draft} active={active} library={library}
      preview={snapshot.items.find(item => item.sourceId === entry.sourceId && item.path === entry.path)} previewId={key}
      currentFileCover={cover === undefined ? entry.coverUrl ? {source: entry.coverUrl, page: entry.coverPdfPage} : undefined : cover ? {source: cover.image, page: cover.page} : undefined}
      saving={saving} dirty={dirty} error={error} onDismissError={() => setError("")} onBack={() => { setPrivateEditor(undefined); setError(""); }}
      onChange={draft => setPrivateEditor(current => current && {...current, draft, dirty: true})}
      onCoverChange={cover => { if (cover && cover.image.size > 6 * 1024 * 1024) { setError("Choose a cover smaller than 6 MB."); return; } setPrivateEditor(current => current && {...current, cover, dirty: true}); }}
      onSave={() => { try { fileUpdate(draft, entry.path); if (cover !== undefined) checkFileCover(cover, entry.path); setPrivateEdits(current => new Map(current).set(key, {draft, cover})); setPrivateEditor(undefined); setError(""); } catch (cause) { setError(cause instanceof Error ? cause.message : "Check File Info."); } }} />;
  }

  if (activeFile) {
    const { key } = activeFile;
    const filename = key instanceof File ? pendingNames.get(key) ?? activeFile.filename : renaming ?? storedRenames.get(activeFile.filename) ?? activeFile.filename;
    const detail = fileDrafts.get(key) ?? makeFileDraft(activeDetails);
    const cover = fileCovers.get(key);
    const currentFileCover = cover === undefined
      ? activeDetails?.cover_url ? { source: activeDetails.cover_url, page: activeDetails.cover_pdf_page ?? undefined } : undefined
      : cover ? { source: cover.image, page: cover.page } : undefined;
    return <FileInfoEditor filename={filename} draft={detail} active={active}
      preview={key instanceof File ? key : fileUrls[activeFile.filename]} previewId={typeof key === "string" ? key : key.name} previewRevision={key instanceof File ? undefined : documentVersions.current[activeFile.filename] ?? undefined} currentFileCover={currentFileCover}
      filenameHint={key instanceof File ? undefined : fileUrls[activeFile.filename] ? undefined : "The PDF is unavailable. Its metadata can still be edited."}
      readOnly={!canEditHosted} saving={saving} dirty={canEditHosted && (fileDrafts.has(key) || fileCovers.has(key) || (key instanceof File && pendingNames.has(key)) || (renaming !== undefined && renaming !== activeFile.filename))}
      onSave={() => void saveActiveFile()}
      onFilenameChange={!canEditHosted ? undefined : key instanceof File ? next => {
        setPendingNames(current => new Map(current).set(key, next));
      } : fileUrls[activeFile.filename] ? setRenaming : undefined}
      error={error} onDismissError={() => setError("")}
      onBack={discardHostedChild} onChange={next => updateFile(key, next)}
      onCoverChange={next => {
        if (next && next.image.size > 6 * 1024 * 1024) { setError("Choose a cover smaller than 6 MB."); return; }
        setFileCovers(current => {
          const covers = new Map(current);
          if (next === null && !activeDetails?.cover_revision) covers.delete(key);
          else covers.set(key, next);
          return covers;
        });
        setError("");
      }} />;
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
        workVersion={() => typeof version.current === "string" ? { id: currentWorkId.current, version: version.current } : undefined}
        onBack={() => setActivePicker(null)}
      />
    );
  }

  const unresolvedUpload = canEditHosted ? pendingHostedUpload(originalAccount.current, workId) : undefined;
  function uploadRow(rowKey: string, filename: string) {
    const activity = uploadActivity?.id === unresolvedUpload?.id ? uploadActivity : undefined;
    return <WorkFileUploadRow key={rowKey} filename={filename} phase={activity?.phase ?? "unconfirmed"}
      onCancel={activity && activity.phase !== "cancelling" ? cancelActiveUpload : undefined}
      actions={!activity && !saving && unresolvedUpload ? <>
        <PanelButton variant="text" onClick={() => void recoverUpload()}>{unresolvedUpload.file ? "Recover" : "Check"}</PanelButton>
        <ConfirmAction key={unresolvedUpload.id} title="Abandon upload recovery?"
          message="The server may have saved this file. Reopen Work Info and check your saved files before uploading again."
          acceptLabel="Abandon recovery" onAccept={() => void recoverUpload(unresolvedUpload.id)}
          trigger={props => <PanelButton {...props} variant="text">Abandon</PanelButton>} />
      </> : undefined} />;
  }
  function fileRow(key: FileKey, filename: string, rowKey: string, remove?: () => void, details?: CatalogueFileDetails) {
    const recovering = key instanceof File && unresolvedUpload?.file === key;
    const canEdit = !recovering && (key instanceof File || Boolean(details));
    return <WorkFileEditorRow key={rowKey} available={typeof key !== "string" || Boolean(fileUrls[filename])}
      title={(fileDrafts.get(key)?.title ?? details?.title)?.trim() || (typeof key === "string" ? storedRenames.get(filename) ?? filename : filename)}
      subtitle={fileSummary(fileDrafts.get(key) ?? makeFileDraft(details))}
      disabled={saving} onOpen={canEdit ? () => { setError(""); setRenaming(storedRenames.get(filename)); childBefore.current = { draft: fileDrafts.get(key), cover: fileCovers.get(key), hadCover: fileCovers.has(key), name: key instanceof File ? pendingNames.get(key) : undefined }; setActiveFile({ key, filename }); } : undefined}
      removal={removeFileButton(rowKey, filename, canEditHosted && !recovering ? remove : undefined)} />;
  }

  return (
    <EditorForm className="personal-book-info catalogue-work-info" onSubmit={(event) => void save(event)}
      noValidate
      header={{ title: "Work Info", saving, onBack }}
      beforeBody={(requiresReopen || error || snapshot.catalogueError) && <PanelIssue key={error || snapshot.catalogueError}
        message={error || (requiresReopen ? "The save could not be confirmed. Your draft is still here." : snapshot.catalogueError || "")}
        dismissible={!requiresReopen} onDismiss={error ? () => setError("") : undefined}
        action={reviewSavedState ? <PanelButton variant="text" disabled={saving} onClick={() => void checkSavedChanges()}>Check saved changes</PanelButton>
          : !error && snapshot.catalogueError ? <PanelButton variant="text" onClick={() => void library.loadCatalogue()}>Retry</PanelButton> : undefined} />}
      afterBody={onOpenReader && <PanelFooter trailing={<PanelButton variant="borderless" disabled={saving || edited || fileDrafts.size > 0 || fileCovers.size > 0 || privateDirty || storedRenames.size > 0} onClick={onOpenReader}>Open PDF</PanelButton>} />}>
        {!snapshot.catalogueReady && !snapshot.catalogueError && <SkeletonStatus label="Loading library file associations…" />}
        <WorkFileEditorSection afterTable={<input ref={uploadInput} type="file" accept="application/pdf,.pdf" multiple hidden disabled={saving || Boolean(unresolvedUpload) || requiresReopen} onChange={(event) => {
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            const invalid = selected.find((file) => !/\.pdf$/i.test(file.name) || file.size > 200 * 1024 * 1024);
            if (invalid) { setError("Choose PDF files no larger than 200 MB."); return; }
            setPendingFiles((current) => [...new Map([...current, ...selected].map((file) => [file.name, file])).values()]);
            setEdited(true); setError("");
          }} />}>
            {unresolvedUpload && (!unresolvedUpload.file || !pendingFiles.includes(unresolvedUpload.file)) && uploadRow(unresolvedUpload.id, unresolvedUpload.filename)}
            {visibleFiles.flatMap(filename => {
              const details = fileDetails.filter(file => file.filename === filename && !removedAssociations.includes(file.id));
              return details.length ? details.map(detail => fileRow(detail.id, filename, detail.id, () => {
                setRemovedAssociations(current => [...current, detail.id]);
                if (chosen?.hostedPdfPage?.file === filename && details.length === 1) setChosen(undefined);
                setEdited(true);
              }, detail)) : fileDetails.some(file => file.filename === filename) ? [] : fileRow(filename, filename, `stored:${filename}`);
            })}
            {pendingFiles.map(file => {
              const filename = pendingNames.get(file) || file.name;
              const rowKey = `pending:${file.name}`;
              if (file === unresolvedUpload?.file) return uploadRow(rowKey, unresolvedUpload.filename);
              if (savingUploads) return <WorkFileUploadRow key={rowKey} filename={filename} phase="queued" onCancel={() => cancelQueuedUpload(file)} />;
              return fileRow(file, filename, rowKey, () => discardPendingFile(file));
            })}
            {privateRows.map(({entry, key}) => {
              const filename = entry.path.split("/").at(-1) ?? entry.path;
              const available = snapshot.items.some(item => item.media === "pdf" && item.sourceId === entry.sourceId && item.path === entry.path);
              const change = privateEdits.get(key);
              return <WorkFileEditorRow key={key} available={available} title={(change?.draft.title ?? entry.title)?.trim() || filename}
                  subtitle={fileSummary(change?.draft ?? privateDraft(entry))} disabled={saving}
                  onOpen={() => { setError(""); setArmedRemoval(undefined); setPrivateEditor({entry, key, draft: change?.draft ?? privateDraft(entry), cover: change?.cover, dirty: false}); }}
                removal={removeFileButton(key, filename, () => { if (key.startsWith("new:")) setAddedPrivate(current => current.filter(file => file.fileId !== entry.fileId)); else setRemovedPrivate(current => [...current, entry.associationId]); setPrivateEdits(current => { const next = new Map(current); next.delete(key); return next; }); if (chosen?.pdfPage?.sourceId === entry.sourceId && chosen.pdfPage.path === entry.path) setChosen(undefined); })} />;
            })}
            <WorkFileEditorAddRow kind="library" disabled={saving || !snapshot.catalogueReady} onClick={() => setLibraryFiles(true)} />
            {canEditHosted && <WorkFileEditorAddRow kind="upload" disabled={saving || Boolean(unresolvedUpload) || requiresReopen} onClick={() => uploadInput.current?.click()} />}
        </WorkFileEditorSection>
        <BibliographyEditorFields disabled={saving || !canEditMetadata}
          title={draft.title} titleRequired onTitleChange={value => edit("title", value)}
          publicationYear={{ value: draft.publicationYear, onChange: value => edit("publicationYear", value) }}
          contributors={<ContributorRoleField role={personRole} onRoleChange={setPersonRole}
            items={draft[personRole].map((author, index) => ({
              key: author.id ? `id:${author.id}` : `name:${author.name}:${index}`,
              label: author.name,
            }))}
            disabled={saving || !canEditMetadata}
            onRemove={(index) => updateAuthors(draft[personRole].filter((_, i) => i !== index))}
            onAdd={() => setActivePicker("authors")}
          />}
          genres={{ values: draft.tags, onRemove: index => updateTags(draft.tags.filter((_, i) => i !== index)), onAdd: () => setActivePicker("tags") }}
          introduction={draft.introduction} onIntroductionChange={value => edit("introduction", value)} />
        {!canEditMetadata && work.cover_img_url && <EditorCoverFields candidates={[]} selected={currentCover} disabled onUpload={() => {}} />}
        {canEditMetadata && <EditorCoverFields
            primaryTiles={showWorkPdfCover ? [...files.filter((filename) => !removedFiles.includes(filename)).map((filename) => ({ id: `stored:${filename}`, name: filename, source: filename as string | File, preview: fileUrls[filename] })),
              ...pendingFiles.map((file) => ({ id: `pending:${file.name}`, name: pendingNames.get(file) || file.name, source: file as string | File, preview: file }))].map((entry) => {
              const selectedPage = selectedPdf?.file === entry.source || (selectedPdf?.file instanceof File && uploadedNames.current.get(selectedPdf.file) === entry.source) ? selectedPdf?.page : undefined;
              return <ReaderFilePreviewTile key={entry.id} file={{ id: entry.id, name: entry.name, preview: entry.preview, unavailable: !entry.preview }} previewRevision={typeof entry.source === "string" ? documentVersions.current[entry.source] ?? undefined : undefined} active={active} disabled={saving} onPageCount={total => recordHostedExtent(entry.source, total)}
                selected={selectedPage !== undefined} selectedPage={selectedPage} showName={false}
                onSelectPage={(page, image) => { setChosen({ id: `pdf:${entry.id}:${page}`, source: image, label: `PDF page ${page}`, hostedPdfPage: { file: entry.source, page } }); setEdited(true); setError(""); }} />;
            }) : undefined}
            additionalTiles={showWorkPdfCover && privateRows.map(({entry, key}) => {
              const preview = snapshot.items.find(item => item.sourceId === entry.sourceId && item.path === entry.path);
              const page = chosen?.pdfPage?.sourceId === entry.sourceId && chosen.pdfPage.path === entry.path ? chosen.pdfPage.page : undefined;
              return <ReaderFilePreviewTile key={key} file={{ id: key, name: entry.path, preview, unavailable: !preview }} library={library} active={active} disabled={saving} onPageCount={total => recordPrivateExtent(entry, key, total)} selected={page !== undefined} selectedPage={page} showName={false} deferFallback onSelectPage={(page, image) => { setChosen({id: `private:${key}:${page}`, source: image, label: `PDF page ${page}`, pdfPage: {sourceId: entry.sourceId, path: entry.path, page}}); setEdited(true); }} />;
            })}
            lookup={{ pending: searchingOnline, disabled: saving || !draft.title.trim(), status: lookupStatus, onSearch: () => {
                searchOnline({ title: draft.title.trim(), author: draft.authors[0]?.name.trim() || "" });
              } }}
            selected={selected}
            disabled={saving}
            candidates={openLibraryCovers}
            onSelect={(candidate) => {
              if (candidate.id === selected?.id && !candidate.match) return;
              if (candidate.source && (!createFromLibrary || typeof candidate.source !== "string" || /^https:\/\/covers\.openlibrary\.org\/b\/id\/[1-9]\d{0,15}-M\.jpg$/.test(candidate.source))) setChosen(candidate);
              const match = candidate.match;
              if (match) {
                setDraft((current) => matchWork(current, match, touched.current));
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
        }
        <EditorMetadataMatches matches={googleMatches} reference={draft.reference} showMatches={canEditMetadata} disabled={saving} onSelect={match => {
          setDraft(current => matchWork(current, match, touched.current));
          setEdited(true);
        }} />
    </EditorForm>
  );
}
