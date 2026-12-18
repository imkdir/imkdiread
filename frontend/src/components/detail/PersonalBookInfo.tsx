import { EditorForm, EditorRemovalButton } from "../../ui/editor";
import { toggleCollectionSelection } from "../../ui/collection";
import { acquireMutationResources, membershipResources } from "../../application/mutationAdmission";
import { MutationCheckpoints, type ReviewSavedState } from "../../application/mutationCheckpoints";
import { QueryLifecycle } from "../../application/queryLifecycle";
import { invalidateQueries } from "../../application/queryInvalidation";
import { useEditorMetadataDiscovery } from "../../hooks/useEditorMetadataDiscovery";
import { useAuth } from "../AuthContext";
import { isCurrentAccountScope, requireAccountScope } from "../../application/accountScope";
import { itemKey } from "../../domain/fileAssociations";
import type { CatalogueWork, MetadataCandidate } from "../../application/catalogueRecords";
import { pdfTitleFromPath, type CatalogueFile } from "../../domain/catalogue";
import { publicationPositionLabel, parsePublicationIndex } from "../../domain/publication";
import { libraryAssociationKey } from "../../../../shared/fileAssociation.mjs";
import { isReadingRange } from "../../../../shared/readingRange.mjs";
import { readerFileSummary } from "../../utils/filePresentation";
import { ContributorRoleField, type ContributorRole } from "./ContributorFields";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { suggestDraftAuthors, enrichAuthorsAfterSave, type AuthorDiscovery, type AuthorToken } from "../../services/authorsService";
import { readPersonalWorkReview, sameSavedCover, privateWrite, matchesPrivateFile, savedNames, exactFileAttachment, exactFileDetachment, readPersonalWorkForReview } from "../../services/personalCatalogueReview";
import {
  PanelButton,
  PanelIssue,
  usePanelSubmission,
} from "../../ui/panel";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { LibraryFilePickerPage } from "./LibraryFilePickerBody";
import { libraryFilePickerInventory } from "./libraryFilePickerInventory";
import { WorkFileEditorSection, WorkFileEditorRow, WorkFileEditorAddRow } from "./WorkFileEditorSection";
import { AuthorsPicker } from "./AuthorsPicker";
import type { CoverCandidate } from "./BookCoverGrid";
import { BibliographyEditorFields, parsePublicationYear } from "./BibliographyEditorFields";
import { EditorCoverFields } from "./EditorCoverFields";
import { EditorMetadataMatches } from "./EditorMetadataMatches";
import { ReaderFilePreviewTile } from "./ReaderFilePreviewTile";
import { FileInfoEditor, type FileDraft, type FileCoverDraft } from "./CatalogueFileDetails";
import { prepareJpegUpload } from "../../utils/imageProcessing";
import { TagsPicker } from "./TagsPicker";
import { applyGenreEdit, listenForGenreEdits, type GenreEdit } from "../../application/genreEdits";
import "./PersonalBookInfo.css";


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

function draftFile(entry: CatalogueFile): FileDraft {
  return {
    title: entry.title, authors: entry.authors, translators: entry.translators, editors: entry.editors, introduction: entry.introduction,
    publisher: entry.edition.publisher, edition: entry.editionLabel ?? "", volumeIndex: String(entry.volumeIndex || ""),
    partIndex: String(entry.partIndex || ""), firstPage: String(entry.pageRange.start), endPage: entry.pageRange.end == null ? "" : String(entry.pageRange.end),
  };
}

// A rebase is explicit; choices that were never edited follow the latest Work.
function rebaseEdits<T extends object>(baseline: T, draft: T, latest: T): T {
  const next = { ...latest };
  for (const key of Object.keys(draft) as (keyof T)[]) {
    if (key === "revision") continue;
    if (JSON.stringify(draft[key]) !== JSON.stringify(baseline[key])) next[key] = draft[key];
  }
  return next;
}


function matchWork(current: Draft, match: MetadataCandidate, touched: ReadonlySet<EditableField>) {
  const { work, reference } = match;
  const matchedTokens: AuthorToken[] = (match.authorRefs?.length
    ? match.authorRefs.map((ref) => ({ name: ref.name, openLibraryId: ref.openLibraryId }))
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
  const { scope, user } = useAuth();
  const { library, snapshot } = usePersonalLibrary();
  const path = file?.path ?? "";
  const [draft, setDraft] = useState(() => makeDraft(work, path));
  const baseline = useRef(draft);
  const [chosen, setChosen] = useState<CoverCandidate>();
  const [edited, setEdited] = useState(false);
  const { saving, beginSaving, endSaving } = usePanelSubmission();
  const [review, setReview] = useState<{ run: ReviewSavedState; conflicted?: boolean }>();
  const [error, setError] = useState("");
  const [personRole, setPersonRole] = useState<ContributorRole>("authors");
  const [activePicker, setActivePicker] = useState<"authors" | "tags" | null>(null);
  const touched = useRef(new Set<EditableField>());
  const [authorDiscovery, setAuthorDiscovery] = useState<AuthorDiscovery | undefined>(() => {
    const title = work.title || pdfTitleFromPath(path);
    return work.authors.length ? { authors: work.authors.map(name => ({ name })) }
      : title || file?.edition.isbn ? { title, isbn: file?.edition.isbn } : undefined;
  });
  const displayedFiles = work.files;
  const editingLocked = saving || Boolean(review);
  const [fileEditor, setFileEditor] = useState<{ file: CatalogueFile; revision: number; draft: FileDraft; cover?: FileCoverDraft; dirty: boolean }>();
  const [armedRemoval, setArmedRemoval] = useState<string>();
  const [picker, setPicker] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const pickerRevision = useRef(0);
  const account = useRef(scope);
  const presentation = useRef(false);
  useLayoutEffect(() => {
    presentation.current = active;
    return () => { presentation.current = false; };
  }, [active]);
  const { openLibraryCovers, openLibraryTags, googleMatches, setGoogleMatches, lookupStatus, searchingOnline, searchOnline } = useEditorMetadataDiscovery(account.current, work.id, active, true);
  function requireAccount() { requireAccountScope(account.current); }
  function beginMembershipMutation() {
    if (!isCurrentAccountScope(account.current) || !beginSaving()) return;
    const latest = library.getSnapshot().catalogue.find(entry => entry.id === work.id);
    const release = acquireMutationResources(account.current, [
      ...membershipResources(work.id, work.catalogueWorkId),
      ...membershipResources(latest?.id, latest?.catalogueWorkId),
    ]);
    if (!release) { endSaving(); setError("Another change to this Library Work is in progress."); }
    return release;
  }
  function openFileInfo(entry: CatalogueFile) {
    setError("");
    if (edited && draft.revision !== work.revision) { setError("Work changed. Reload latest before editing File Info."); return; }
    setFileEditor({ file: entry, revision: work.revision, dirty: false, draft: draftFile(entry) });
  }
  function openPicker() {
    setError("");
    if (edited && draft.revision !== work.revision) { setError("Work changed. Reload latest before adding files."); return; }
    setFilter(""); setSelectedFiles([]); pickerRevision.current = work.revision; setPicker(true);
  }
  function saveIssue(checkpoints: MutationCheckpoints, cause: unknown, fallback: string) {
    if (!isCurrentAccountScope(account.current)) return;
    setError(checkpoints.issue(cause, fallback));
    if (checkpoints.reviewSavedState) setReview({ run: checkpoints.reviewSavedState });
  }
  async function checkSavedChanges() {
    if (!review || saving) return;
    const release = beginMembershipMutation();
    if (!release) return;
    try {
      const state = await review.run();
      if (state === "conflict") {
        setReview({ ...review, conflicted: true });
        setError("The saved Work differs from this draft. Nothing was retried. Keep your draft on the latest revision to review before saving again.");
        return;
      }
      setReview(undefined);
      setError(state === "saved" ? "Saved changes confirmed. Any remaining edits are still here." : "The saved Work is unchanged. You can try Save again.");
    } catch (cause) {
      if (isCurrentAccountScope(account.current)) setError(cause instanceof Error ? cause.message : "Couldn’t check saved changes.");
    } finally { release(); endSaving(); }
  }
  function keepOnLatest(latest: CatalogueWork) {
    const latestDraft = makeDraft(latest, path);
    const previousBaseline = baseline.current;
    setDraft(current => rebaseEdits(previousBaseline, current, latestDraft));
    baseline.current = latestDraft;
    if (fileEditor) {
      const found = latest.files.find(entry => entry.associationId === fileEditor.file.associationId);
      if (!found) return;
      setFileEditor({ ...fileEditor, file: found, revision: latest.revision, draft: rebaseEdits(draftFile(fileEditor.file), fileEditor.draft, draftFile(found)) });
    }
    if (picker) {
      pickerRevision.current = latest.revision;
      setSelectedFiles(current => current.filter(id => !latest.files.some(file => file.fileId === id)));
    }
    setDetectedExtent(current => current && latest.files.some(entry => entry.associationId === current.file.associationId &&
      entry.pageRange.end == null && entry.pageRange.start <= current.total) ? { ...current, revision: latest.revision } : undefined);
  }
  async function keepDraftOnLatest() {
    if (saving) return;
    const release = beginMembershipMutation();
    if (!release) return;
    try {
      const latest = await readPersonalWorkForReview(work.id);
      requireAccount();
      if (!latest || (fileEditor && !latest.files.some(entry => entry.associationId === fileEditor.file.associationId))) {
        setError("This Work or file is no longer available. Your draft is still here; nothing was written.");
        return;
      }
      if (latest.catalogueWorkId !== work.catalogueWorkId) { setError("This Work’s Library link changed. Your draft is still here; nothing was written."); return; }
      keepOnLatest(latest);
      library.updateCatalogue([latest]);
      setReview(undefined);
      setError("Draft kept on the latest revision. Review your edits before saving again.");
    } catch (cause) {
      if (isCurrentAccountScope(account.current)) setError(cause instanceof Error ? cause.message : "Couldn’t load the latest Work.");
    } finally { release(); endSaving(); }
  }
  const reviewAction = review ? <PanelButton type="button" variant="bordered" size="sm" disabled={saving}
    onClick={() => void (review.conflicted ? keepDraftOnLatest() : checkSavedChanges())}>
    {review.conflicted ? "Keep draft on latest" : "Check saved changes"}
  </PanelButton> : undefined;
  function publishWork(saved: CatalogueWork) {
    library.updateCatalogue([saved]);
    baseline.current = { ...baseline.current, revision: saved.revision };
    setDraft(current => ({ ...current, revision: saved.revision }));
  }
  async function attachFiles(fileIds: string[]) {
    if (saving || review || !fileIds.length) return;
    const release = beginMembershipMutation();
    if (!release) return;
    setError("");
    const revision = pickerRevision.current;
    const before = work.files;
    const checkpoints = new MutationCheckpoints(account.current);
    try {
      await checkpoints.stage("Library file attachment", () => privateWrite(`/api/personal-catalogue/works/${work.id}/files`, work.id, { method: "POST", body: JSON.stringify({ revision, fileIds }) }), saved => {
        publishWork(saved);
        setPicker(false);
      }, () => invalidateQueries(account.current, "workMetadata"), { readSavedState: () => readPersonalWorkReview(work.id, revision, saved => exactFileAttachment(saved, before, fileIds)) });
    } catch (cause) { saveIssue(checkpoints, cause, "Couldn’t add files."); }
    finally { release(); endSaving(); }
  }
  async function removeFile(entry: CatalogueFile) {
    if (saving || review) return;
    setArmedRemoval(undefined); setError("");
    if (edited && draft.revision !== work.revision) { setError("Work changed. Review the latest saved Work before removing a file."); return; }
    // Local quotes must be imported first; their source cannot be validated after detach.
    if (snapshot.preferences.reading[libraryAssociationKey(work.id, entry.associationId)]?.quotes?.length ||
        snapshot.preferences.reading[itemKey(entry.sourceId, entry.path)]?.quotes?.length) {
      setError("Import the local quotes before removing this file association."); return;
    }
    const release = beginMembershipMutation();
    if (!release) return;
    const checkpoints = new MutationCheckpoints(account.current);
    const revision = work.revision;
    try {
      await checkpoints.stage("Library file detachment", () => privateWrite(`/api/personal-catalogue/works/${work.id}/files/${entry.associationId}`, work.id, {
        method: "DELETE", body: JSON.stringify({ revision }),
      }), saved => {
        publishWork(saved);
        setChosen(current => current?.pdfPage?.sourceId === entry.sourceId && current.pdfPage.path === entry.path ? undefined : current);
      }, () => invalidateQueries(account.current, "workMetadata"), { readSavedState: () => readPersonalWorkReview(work.id, revision, saved => exactFileDetachment(saved, work.files, entry.associationId)) });
    } catch (cause) { saveIssue(checkpoints, cause, "Couldn’t remove file association."); }
    finally { release(); endSaving(); }
  }
  async function saveFileInfo() {
    if (!fileEditor || saving || review) return;
    const { draft, file: entry, revision, cover } = fileEditor;
    const firstPage = Number(draft.firstPage);
    let volumeIndex: number | null, partIndex: number | null;
    try { volumeIndex = parsePublicationIndex(draft.volumeIndex); partIndex = parsePublicationIndex(draft.partIndex); }
    catch { setError("Check Volume and Part."); return; }
    const range = { start: firstPage, end: draft.endPage.trim() ? Number(draft.endPage) : null };
    if (!isReadingRange(range) || (volumeIndex !== null && (!Number.isSafeInteger(volumeIndex) || volumeIndex < 1))) {
      setError("Check Page one, Page end and Volume."); return;
    }
    const release = beginMembershipMutation();
    if (!release) return;
    setError("");
    const checkpoints = new MutationCheckpoints(account.current);
    try {
      requireAccount();
      const publisher = user?.role === "admin" && draft.publisher !== entry.edition.publisher ? draft.publisher : undefined;
      const intended = { revision, ...draft, publisher, firstPage, endPage: range.end, volumeIndex, partIndex, editionLabel: draft.edition, clearCover: cover === null, coverPage: cover?.page };
      const metadata = JSON.stringify(intended);
      const image = cover ? await prepareJpegUpload(cover.image) : undefined;
      let body: string | FormData = metadata;
      if (image) {
        body = new FormData();
        body.append("metadata", metadata);
        body.append("file", image);
      }
      requireAccount();
      await checkpoints.stage("Library File Info", () => privateWrite(`/api/personal-catalogue/works/${work.id}/files/${entry.associationId}`, work.id, { method: "PUT", body }), saved => {
        publishWork(saved);
        setFileEditor(undefined);
      }, () => invalidateQueries(account.current, "workMetadata"), { readSavedState: () => readPersonalWorkReview(work.id, revision, async saved => {
        const file = saved.files.find(file => file.associationId === entry.associationId);
        return Boolean(file && await matchesPrivateFile(file, entry, intended, account.current.signal, image));
      }) });
    } catch (cause) { saveIssue(checkpoints, cause, "Couldn’t save File Info."); }
    finally { release(); endSaving(); }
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

  useLayoutEffect(() => {
    if (edited || saving || review || draft.revision === work.revision && (!work.catalogueWorkId || draft.title === work.title)) return;
    baseline.current = makeDraft(work, path);
    setDraft(baseline.current);
  }, [work, path, edited, saving, review, draft.revision, draft.title]);


  useLayoutEffect(() => {
    if (!active || saving || review || work.catalogueWorkId || !authorDiscovery) return;
    const owner = new QueryLifecycle<AuthorToken[]>({
      scope: account.current, key: JSON.stringify([work.id, authorDiscovery]),
      retrieve: signal => suggestDraftAuthors(authorDiscovery, signal),
      publish: authors => {
        if (!authors.length || touched.current.has("authors")) return;
        const explicit = Boolean(authorDiscovery.authors?.length);
        if (!explicit && touched.current.has("title")) return;
        // A bounded suggestion batch must not truncate an authored contributor list.
        setDraft(current => ({ ...current, authors: explicit ? current.authors.map(token =>
          authors.find(author => (token.id !== undefined && token.id === author.id) ||
            (token.openLibraryId && token.openLibraryId === author.openLibraryId) ||
            token.name.toLowerCase() === author.name.toLowerCase()) ?? token) : authors }));
        if (!explicit && !work.authors.length) setEdited(true);
      },
      publishError: () => { /* Keep authored names when discovery is unavailable. */ },
      onSettled: () => setAuthorDiscovery(undefined),
    });
    void owner.load();
    return () => owner.cancel();
  }, [active, saving, work.id, work.catalogueWorkId, work.authors.length, authorDiscovery, review]);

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

  const genreDirectoryChanged = useEffectEvent((change: GenreEdit) => {
    const next = applyGenreEdit(draft.tags, change);
    if (JSON.stringify(next) !== JSON.stringify(draft.tags)) updateTags(next);
  });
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

  function discoverCandidateAuthors(match: MetadataCandidate) {
    const refs = match.authorRefs?.length ? match.authorRefs : match.work.authors.map(name => ({ name }));
    setAuthorDiscovery(refs.length && !touched.current.has("authors") ? { authors: refs } : undefined);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || work.catalogueWorkId || !isCurrentAccountScope(account.current)) return;
    if (review) { setError(current => current || "Check saved changes before retrying. Your draft is still here."); return; }
    if (!draft.title.trim()) { setError("Enter a title."); return; }
    if (!event.currentTarget.reportValidity()) return;
    if (!hasChanges) { setError("No changes to save."); return; }
    if (edited && draft.revision !== work.revision) { setError("Work Info changed since this draft was opened."); return; }
    const release = beginMembershipMutation();
    if (!release) return;
    setAuthorDiscovery(undefined);
    setError("");
    const checkpoints = new MutationCheckpoints(account.current);
    let savedBibliography = false;
    try {
      requireAccount();
      let catalogueWork = work;
      // A detected file extent is a file operation, not a Work metadata edit.
      // Acknowledge a successful Work write before attempting any later file write.
      if (edited) {
        const cover = chosen?.source ?? work.coverUrl;
        const pdfOrigin = chosen?.pdfPage;
        const image = cover instanceof File ? cover : undefined;
        const intent = {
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
        };
        const metadata = JSON.stringify(intent);
        const prepared = image ? await prepareJpegUpload(image) : undefined;
        let body: string | FormData = metadata;
        if (prepared) {
          body = new FormData();
          body.append("metadata", metadata);
          body.append("file", prepared);
        }
        requireAccount();
        catalogueWork = await checkpoints.stage("Work bibliography", () => privateWrite("/api/personal-catalogue/works/" + work.id, work.id, { method: "PUT", body }), saved => {
          savedBibliography = true;
          baseline.current = makeDraft(saved, path);
          setDraft(baseline.current);
          touched.current.clear();
          setChosen(undefined);
          setEdited(false);
          setGoogleMatches([]);
          if (pendingExtent) setDetectedExtent({ ...pendingExtent, revision: saved.revision });
          library.updateCatalogue([saved]);
        }, () => invalidateQueries(account.current, "workBibliography"), { readSavedState: () => readPersonalWorkReview(work.id, intent.revision, async saved => {
          const expected = intent.work;
          const namesMatch = (actual: string[], names: string[]) => JSON.stringify(actual.map(name => name.toLowerCase())) === JSON.stringify(savedNames(names, 16).map(name => name.toLowerCase()));
          const committed = saved.title === expected.title.trim().slice(0, 240) &&
            saved.description === expected.description.trim().slice(0, 2400) &&
            (saved.publicationYear ?? null) === expected.publicationYear &&
            namesMatch(saved.authors, expected.authors) && namesMatch(saved.translators ?? [], expected.translators) &&
            namesMatch(saved.editors ?? [], expected.editors) && namesMatch(saved.tags, expected.tags) &&
            saved.reference?.provider === expected.reference?.provider && saved.reference?.id === expected.reference?.id;
          return committed && (prepared ? (
            saved.coverPdfPage?.sourceId === pdfOrigin?.sourceId && saved.coverPdfPage?.path === pdfOrigin?.path &&
            saved.coverPdfPage?.page === pdfOrigin?.page && await sameSavedCover(saved.coverUrl, prepared, account.current.signal)
          ) : !chosen || saved.coverUrl === expected.coverUrl);
        }, Boolean(prepared)) });
      }
      if (pendingExtent) {
        const entry = catalogueWork.files.find(candidate => candidate.associationId === pendingExtent.file.associationId);
        if (entry && entry.pageRange.end == null && entry.pageRange.start <= pendingExtent.total) {
          const metadata = { revision: catalogueWork.revision, firstPage: entry.pageRange.start, endPage: pendingExtent.total, volumeIndex: entry.volumeIndex ?? null, partIndex: entry.partIndex ?? null, editionLabel: entry.editionLabel };
          requireAccount();
          catalogueWork = await checkpoints.stage("file extent", () => privateWrite(`/api/personal-catalogue/works/${work.id}/files/${entry.associationId}`, work.id, { method: "PUT", body: JSON.stringify(metadata) }), saved => {
            setDetectedExtent(undefined);
            baseline.current = makeDraft(saved, path);
            setDraft(baseline.current);
            library.updateCatalogue([saved]);
          }, () => invalidateQueries(account.current, "workMetadata"), { readSavedState: () => readPersonalWorkReview(work.id, metadata.revision, saved => {
            const current = saved.files.find(file => file.associationId === entry.associationId);
            return current?.pageRange.start === metadata.firstPage && current?.pageRange.end === metadata.endPage;
          }) });
        }
        setDetectedExtent(undefined);
      }
      baseline.current = makeDraft(catalogueWork, path);
      setDraft(baseline.current);
      touched.current.clear();
      setChosen(undefined);
      setEdited(false);
      setGoogleMatches([]);
      if (presentation.current) onSaved();
    } catch (cause) {
      saveIssue(checkpoints, cause, "Couldn’t save Work Info.");
    } finally {
      release();
      endSaving();
      if (savedBibliography && isCurrentAccountScope(account.current)) {
        const refs = draft.authors.map(({ name, openLibraryId }) => ({ name, openLibraryId }));
        if (refs.length) void enrichAuthorsAfterSave({ authors: refs }).catch(() => { /* The Work is already saved. */ });
      }
    }
  }

  if (fileEditor) {
    const entry = fileEditor.file;
    const preview = snapshot.items.find(item => item.sourceId === entry.sourceId && item.path === entry.path);
    const cover = fileEditor.cover;
    return <FileInfoEditor filename={entry.path.split("/").at(-1) ?? entry.path} draft={fileEditor.draft} active={active}
      preview={preview} library={library} saving={saving} saveLocked={Boolean(review)} dirty={fileEditor.dirty} error={error} issueAction={reviewAction} onDismissError={review ? undefined : () => setError("")}
      currentFileCover={cover === undefined ? entry.coverUrl ? { source: entry.coverUrl, page: entry.coverPdfPage } : undefined : cover ? { source: cover.image, page: cover.page } : undefined}
      onBack={() => { if (!review) { setFileEditor(undefined); setError(""); } }} onSave={() => void saveFileInfo()}
      onChange={draft => setFileEditor(current => current && ({ ...current, draft, dirty: true }))}
      onCoverChange={cover => { if (cover && cover.image.size > 6 * 1024 * 1024) { setError("Choose a cover smaller than 6 MB."); return; } setFileEditor(current => current && ({ ...current, cover, dirty: true })); }} />;
  }
  if (picker) {
    const attached = new Set(displayedFiles.map(entry => entry.fileId));
    const inventory = libraryFilePickerInventory(snapshot, attached);
    return <LibraryFilePickerPage inventory={inventory} filter={filter} onFilterChange={setFilter} selected={selectedFiles}
      disabled={editingLocked} keepEmptyTable saving={saving} error={error} issueAction={reviewAction} onDismissError={review ? undefined : () => setError("")}
      onBack={() => { if (!review) setPicker(false); }} onSave={files => void attachFiles(files.map(entry => entry.fileId))}
      onClearUnavailable={ids => setSelectedFiles(current => current.filter(id => !ids.includes(id)))}
      onToggle={id => setSelectedFiles(current => toggleCollectionSelection(current, id))} />;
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
    <EditorForm className="personal-book-info" onSubmit={(event) => void save(event)}
      noValidate
      header={{ title: "Work Info", saving, onBack, readOnly: Boolean(work.catalogueWorkId) }}
      beforeBody={(error || (draft.revision !== work.revision && edited) || pdf.failed) && <PanelIssue
        key={error || (draft.revision !== work.revision && edited ? `revision:${work.revision}` : "pdf-preview")}
        message={error || (draft.revision !== work.revision && edited ? "Work Info changed since this draft was opened." : "PDF previews unavailable.")}
        dismissible={!review}
        onDismiss={error && !review ? () => setError("") : undefined}
        action={reviewAction ?? (draft.revision !== work.revision && edited
          ? <PanelButton type="button" variant="bordered" size="sm" disabled={saving} onClick={() => void keepDraftOnLatest()}>Keep draft on latest</PanelButton>
          : undefined)} />}>
        <WorkFileEditorSection>
          {work.hostedFiles?.map(entry => <WorkFileEditorRow key={entry.id} available={Boolean(work.hostedFileUrls?.[entry.filename])}
            title={entry.title || entry.filename} subtitle={readerFileSummary(publicationPositionLabel(entry.volume_index, entry.part_index), entry.edition)}
            removal={<PanelButton variant="icon" icon="minus-circle" size="sm" iconSize={20} className="catalogue-file-action catalogue-file-remove catalogue-file-remove--locked" aria-label={`Cannot remove ${entry.filename}`} disabled />} />)}
          {displayedFiles.map(entry => {
            const filename = entry.path.split("/").at(-1) ?? entry.path;
            const available = snapshot.items.some(item => item.media === "pdf" && item.sourceId === entry.sourceId && item.path === entry.path);
            const armed = armedRemoval === entry.associationId;
            return <WorkFileEditorRow key={entry.associationId} available={available} title={entry.title || filename}
                subtitle={readerFileSummary(publicationPositionLabel(entry.volumeIndex, entry.partIndex), entry.editionLabel)}
                disabled={editingLocked} onOpen={() => { setArmedRemoval(undefined); openFileInfo(entry); }}
              removal={<EditorRemovalButton label={filename} armed={armed} disabled={editingLocked}
                className="catalogue-file-action catalogue-file-remove"
                onBlurDisarm={() => setArmedRemoval(current => current === entry.associationId ? undefined : current)}
                onEscapeDisarm={() => setArmedRemoval(undefined)} onArm={() => setArmedRemoval(entry.associationId)}
                onConfirm={() => void removeFile(entry)} />} />;
          })}
          <WorkFileEditorAddRow kind="library" disabled={editingLocked} onClick={openPicker} />
        </WorkFileEditorSection>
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
              searchOnline({ title: draft.title.trim(), author: draft.authors[0]?.name.trim() || "", isbn: file?.edition.isbn });
            } }}
            candidates={openLibraryCovers}
            onSelect={(candidate) => {
              if (candidate.id === selected?.id && !candidate.match) return;
              if (candidate.source) setChosen(candidate);
              const match = candidate.match;
              if (match) {
                setDraft((current) => matchWork(current, match, touched.current));
                discoverCandidateAuthors(match);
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
        <EditorMetadataMatches matches={googleMatches} reference={draft.reference} disabled={saving} onSelect={match => {
          setDraft(current => matchWork(current, match, touched.current));
          discoverCandidateAuthors(match);
          setEdited(true);
        }} />
    </EditorForm>
  );
}
