import { useEffect, useRef, useState, type FormEvent } from "react";
import { authorRecordToToken, resolveAuthors, type AuthorToken } from "../../services/authorsService";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { personalAPI, type CatalogueFile, type CatalogueWork, type MetadataCandidate, type MetadataLookup } from "../../services/personalCatalogue";
import type { CatalogueFileDetails, Work } from "../../types";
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
import { request } from "../../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../../utils/apiResponse";
import { formatTagLabel } from "../../utils/tags";
import { AppIcon } from "../AppIcon";
import { AuthorsPicker } from "./AuthorsPicker";
import { BookCoverGrid, type CoverCandidate } from "./BookCoverGrid";
import { FileInfoEditor, type FileCoverDraft, type FileDraft } from "./CatalogueFileDetails";
import { ReaderFilePreviewTile } from "./ReaderFiles";
import { CatalogueLibraryFiles } from "./CatalogueLibraryFiles";
import { TagsPicker } from "./TagsPicker";
import "./PersonalBookInfo.css";

const googleAttribution = "https://books.google.com/googlebooks/images/poweredby.png";
const googleBookURL = (id: string) => "https://books.google.com/books?id=" + id;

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
    authors: tokensFromWork(work),
    tags: work.tags ?? [],
    introduction: work.introduction ?? "",
    reference: undefined as MetadataCandidate["reference"] | undefined,
  };
}

type Draft = ReturnType<typeof makeDraft>;
type EditableField = "title" | "authors" | "tags" | "introduction";
type FileKey = string | File;

function makeFileDraft(file?: CatalogueFileDetails): FileDraft {
  return {
    volumeIndex: file?.volume_index == null ? "" : String(file.volume_index),
    edition: file?.edition ?? "",
    firstPage: String(file?.page_start ?? 1),
    pageCount: file?.page_end == null ? "0" : String(file.page_end - file.page_start + 1),
  };
}

function fileUpdate(draft: FileDraft, filename: string) {
  const page_start = Number(draft.firstPage);
  const count = Number(draft.pageCount);
  const last = page_start + count - 1;
  if (!Number.isSafeInteger(page_start) || page_start < 1 || !Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(last)) {
    throw new Error("Check the page one and page count for " + filename + ".");
  }
  const volume_index = draft.volumeIndex === "" ? null : Number(draft.volumeIndex);
  if (volume_index !== null && (!Number.isSafeInteger(volume_index) || volume_index < 1)) {
    throw new Error("Enter a volume number of 1 or higher for " + filename + ", or leave it blank.");
  }
  return { page_start, page_end: count ? last : null, edition: draft.edition.trim() || null, volume_index };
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

function checkFileCover(cover: FileCoverDraft, range: Pick<CatalogueFileDetails, "page_start" | "page_end"> | undefined, filename: string) {
  const page = cover?.page;
  if (page !== undefined && range && (page < range.page_start || (range.page_end !== null && page > range.page_end))) {
    throw new Error("Choose a cover within the page range for " + filename + ".");
  }
}

function accountGuard() {
  const token = localStorage.getItem("token");
  return () => {
    if (localStorage.getItem("token") !== token) throw new Error("Account changed. Reopen Book Info.");
  };
}

function matchWork(current: Draft, match: MetadataCandidate, touched: ReadonlySet<EditableField>): Draft {
  const { work, reference } = match;
  const matchedTokens: AuthorToken[] = match.authorRefs?.length
    ? match.authorRefs.map((ref) => ({ name: ref.name }))
    : work.authors.map((name) => ({ name }));
  return {
    ...current,
    title: touched.has("title") ? current.title : work.title || current.title,
    authors: touched.has("authors") ? current.authors : matchedTokens.length ? matchedTokens : current.authors,
    tags: touched.has("tags") ? current.tags : work.tags.length ? work.tags : current.tags,
    introduction: touched.has("introduction") ? current.introduction : work.description || current.introduction,
    reference,
  };
}

export function CatalogueBookInfo({
  work,
  active,
  newWork = false,
  onBack,
  onSaved,
  onFileSaved,
  onOpenReader,
}: {
  work: Work;
  active: boolean;
  newWork?: boolean;
  onBack: () => void;
  onSaved: (coverUpdated: boolean) => Promise<void> | void;
  onFileSaved?: () => Promise<void> | void;
  onOpenReader?: () => void;
}) {
  const { snapshot, library } = usePersonalLibrary();
  const privateWork = snapshot.catalogue.find(entry => entry.catalogueWorkId === work.id);
  const [initialPrivateFile, setInitialPrivateFile] = useState<CatalogueFile>();
  const version = useRef<string | null | undefined>(newWork ? null : work.metadata_version);
  const uploadedNames = useRef(new Map<File, string>());
  const uploadedDetails = useRef(new Map<File, CatalogueFileDetails>());
  const [coverOrigin, setCoverOrigin] = useState(work.cover_pdf_file);
  const [fileUrls, setFileUrls] = useState(() => Object.fromEntries(Object.entries(work.files ?? {}).filter(([name]) => work.file_versions?.[name] !== null)));
  const [files, setFiles] = useState(() => Object.keys(fileUrls));
  const detailsVersion = useRef(work.file_details?.version ?? null);
  const [fileDetails, setFileDetails] = useState(work.file_details?.files ?? []);
  const [fileDrafts, setFileDrafts] = useState(new Map<FileKey, FileDraft>());
  const [fileCovers, setFileCovers] = useState(new Map<FileKey, FileCoverDraft>());
  const [activeFile, setActiveFile] = useState<{ key: FileKey; filename: string }>();
  const fileVersions = useRef(work.file_versions ?? {});
  const [removedAssociations, setRemovedAssociations] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<string>();
  const [armedRemoval, setArmedRemoval] = useState<string>();
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [pendingNames, setPendingNames] = useState(new Map<File, string>());
  const uploadInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(() => makeDraft(work));
  const [chosen, setChosen] = useState<CoverCandidate>();
  const [edited, setEdited] = useState(false);
  const [libraryFiles, setLibraryFiles] = useState(false);
  const [stagedLibraryFiles, setStagedLibraryFiles] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [openLibraryCovers, setOpenLibraryCovers] = useState<CoverCandidate[]>([]);
  const [openLibraryTags, setOpenLibraryTags] = useState<string[]>([]);
  const [googleMatches, setGoogleMatches] = useState<MetadataCandidate[]>([]);
  const [lookup, setLookup] = useState<{ title: string; author: string }>();
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [lookupStatus, setLookupStatus] = useState("");
  const [activePicker, setActivePicker] = useState<"authors" | "tags" | null>(null);
  const touched = useRef(new Set<EditableField>());

  const metadataEndpoint = "/api/works/" + encodeURIComponent(work.id);
  const removedFiles = [...new Set(fileDetails.map(entry => entry.filename))].filter(filename => {
    const details = fileDetails.filter(entry => entry.filename === filename);
    return details.length > 0 && details.every(entry => removedAssociations.includes(entry.id));
  });
  const visibleFiles = [...new Set([...files, ...fileDetails.map(file => file.filename)])].filter(filename => !removedFiles.includes(filename) && (!fileDetails.some(entry => entry.filename === filename) || fileDetails.some(entry => entry.filename === filename && !removedAssociations.includes(entry.id))));
  const showWorkPdfCover = visibleFiles.length + pendingFiles.length <= 1;
  const activeDetails = fileDetails.find(file => file.id === activeFile?.key);

  function updateFile(key: FileKey, value: FileDraft) {
    setFileDrafts(current => new Map(current).set(key, value));
  }

  function fileSummary(detail: FileDraft) {
    const index = Number(detail.volumeIndex);
    const title = Number.isSafeInteger(index) && index > 0
      ? work.volumes?.find(volume => volume.position === index)?.title ?? `Volume ${index}` : undefined;
    const count = Number(detail.pageCount);
    return [title, detail.edition.trim(), count > 0 ? `${count} ${count === 1 ? "page" : "pages"}` : undefined].filter(Boolean).join(" · ");
  }

  function removeFileButton(key: string, filename: string, remove: () => void) {
    const armed = armedRemoval === key;
    return <PanelButton variant="icon" icon="minus-circle" size="sm" iconSize={20}
      className={`catalogue-file-action catalogue-file-remove${armed ? " is-armed" : ""}`} tone={armed ? "danger" : "default"}
      aria-label={armed ? `Confirm removal of ${filename}` : `Remove ${filename}`}
      aria-pressed={armed} title={armed ? "Click again to remove from Work" : "Remove from Work"} disabled={saving}
      onBlur={() => setArmedRemoval((current) => current === key ? undefined : current)}
      onKeyDown={(event) => { if (event.key === "Escape") setArmedRemoval(undefined); }}
      onClick={() => {
        if (armed) { setArmedRemoval(undefined); remove(); }
        else setArmedRemoval(key);
      }} />;
  }

  const currentCover = work.cover_img_url
    ? { id: work.cover_img_url, source: work.cover_img_url, label: "Current cover" }
    : undefined;
  const workCoverSelection = !showWorkPdfCover && chosen?.hostedPdfPage ? undefined : chosen;
  const selectedPdf = !showWorkPdfCover ? undefined : workCoverSelection ? workCoverSelection.hostedPdfPage : coverOrigin && work.cover_pdf_page ? { file: coverOrigin, page: work.cover_pdf_page } : undefined;
  const pageOne = fileDetails.find(entry => entry.filename === selectedPdf?.file)?.page_start ?? 1;
  const selectedInWindow = selectedPdf && selectedPdf.page >= pageOne && selectedPdf.page < pageOne + 20 && (typeof selectedPdf.file === "string" ? files.includes(selectedPdf.file) && !removedFiles.includes(selectedPdf.file) && Boolean(fileUrls[selectedPdf.file]) : pendingFiles.includes(selectedPdf.file) || uploadedNames.current.has(selectedPdf.file));
  const selected = selectedInWindow ? undefined : workCoverSelection ?? currentCover;

  useEffect(() => { if (!active) setArmedRemoval(undefined); }, [active]);

  useEffect(() => {
    if (!active || !lookup) return;
    const controller = new AbortController();
    async function search({ title, author }: NonNullable<typeof lookup>) {
      try {
        const query = new URLSearchParams({ title, author });
        const result = await personalAPI<MetadataLookup>("/api/personal-catalogue/lookup?" + query, {
          signal: controller.signal,
          timeoutMs: 28_000,
        });
        if (controller.signal.aborted) return;
        const openMatches = result.matches.filter(({ reference }) => reference.provider === "open-library");
        const covers = openMatches.flatMap((match) => {
          const { work: matchWorkMeta, coverUrl, coverUrls } = match;
          return (coverUrls?.length ? coverUrls : [coverUrl]).filter(Boolean).map((url, index) => ({
            id: url,
            source: url,
            label: `Open Library · ${matchWorkMeta.title}${index ? ` (${index + 1})` : ""}`,
            match,
          }));
        });
        const discoveredTags = [...new Set(openMatches.flatMap((match) => match.work.tags).filter(Boolean))];
        const google = result.matches.filter(({ reference }) => reference.provider === "google-books");
        setOpenLibraryCovers(covers);
        setOpenLibraryTags(discoveredTags);
        setGoogleMatches(google);
        setLookupStatus(covers.length || google.length ? "" : result.unavailable.length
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
      /* Keep match author names if Open Library author enrichment fails. */
    }
  }

  async function saveFileUpdates(updates: (ReturnType<typeof fileUpdate> & { id: string })[], requireSession: () => void) {
    if (!updates.length) return;
    requireSession();
    const response = await request(metadataEndpoint + "/file-details", {
      method: "PUT",
      body: JSON.stringify({ expectedVersion: detailsVersion.current, files: updates }),
    });
    const result = await readJsonSafe<{ version: string | null; files?: CatalogueFileDetails[]; fileVersions?: Record<string, string | null>; error?: string }>(response);
    if (!response.ok || !result?.files) throw new Error(getApiErrorMessage(result, "Couldn’t save File Info."));
    detailsVersion.current = result.version;
    fileVersions.current = { ...fileVersions.current, ...result.fileVersions };
    setFileDetails(result.files);
    setFileDrafts(current => {
      const next = new Map(current);
      for (const { id } of updates) next.delete(id);
      return next;
    });
  }

  async function saveFileCover(key: FileKey, file: CatalogueFileDetails, cover: FileCoverDraft, requireSession: () => void) {
    requireSession();
    const form = cover ? new FormData() : undefined;
    if (form && cover) {
      form.append("file", cover.image);
      form.append("expectedRevision", file.cover_revision ?? "");
      if (cover.page !== undefined) form.append("pdfPage", String(cover.page));
    }
    const response = await request(metadataEndpoint + "/file-details/" + file.id + "/cover", {
      method: cover ? "PUT" : "DELETE",
      body: form ?? JSON.stringify({ expectedRevision: file.cover_revision }),
    });
    const result = await readJsonSafe<{ revision: string | null; url: string | null; associationVersion?: string; status?: number; error?: string }>(response);
    if (!response.ok || result?.status !== 200) throw new Error(getApiErrorMessage(result, "Couldn’t save the cover for " + file.filename + "."));
    setFileDetails(current => current.map(entry => entry.id === file.id ? {
      ...entry, association_version: result.associationVersion, cover_revision: result.revision, cover_url: result.url, cover_pdf_page: cover?.page ?? null,
    } : entry));
    setFileCovers(current => { const next = new Map(current); next.delete(file.id); next.delete(key); return next; });
  }

  async function mutateStoredFile(file: CatalogueFileDetails, filename?: string) {
    const requireSession = accountGuard();
    requireSession();
    const response = await request(metadataEndpoint + "/file-details/" + file.id, {
      method: filename === undefined ? "DELETE" : "PATCH",
      body: JSON.stringify({ expectedWitness: file.association_version, expectedVersion: fileVersions.current[file.filename] ?? null, filename }),
    });
    const result = await readJsonSafe<{ success?: boolean; version: string | null; files?: CatalogueFileDetails[]; fileVersions?: Record<string, string | null>; error?: string }>(response);
    if (!response.ok || !result?.success || !result.files) throw new Error(getApiErrorMessage(result, "Couldn’t modify " + file.filename + "."));
    requireSession();
    detailsVersion.current = result.version;
    fileVersions.current = result.fileVersions ?? {};
    setFileDetails(result.files);
    setFiles(Object.keys(fileVersions.current).filter(name => Boolean(fileVersions.current[name])));
    setFileUrls(Object.fromEntries(Object.entries(fileVersions.current).filter(([, value]) => Boolean(value)).map(([name]) => [name, `/files/${encodeURIComponent(name)}`])));
    if (filename && filename !== file.filename) {
      setCoverOrigin(current => current === file.filename ? filename : current);
      setChosen(current => current?.hostedPdfPage?.file === file.filename ? { ...current, hostedPdfPage: { file: filename, page: current.hostedPdfPage.page } } : current);
      for (const [pending, name] of uploadedNames.current) if (name === file.filename) uploadedNames.current.set(pending, filename);
      setActiveFile(current => current && ({ ...current, filename }));
      setRenaming(undefined);
    }
    return result.files;
  }

  async function saveActiveFile() {
    if (!activeFile || saving) return;
    const { key, filename } = activeFile;
    setSaving(true);
    setError("");
    try {
      const details = fileDrafts.get(key);
      const update = details ? fileUpdate(details, filename) : undefined;
      const cover = fileCovers.get(key);
      if (cover !== undefined) checkFileCover(cover, update ?? activeDetails, filename);
      if (key instanceof File) {
        const name = customUploadName(key, pendingNames.get(key));
        if (name) setPendingNames(current => new Map(current).set(key, name));
      } else if (activeDetails) {
        const requireSession = accountGuard();
        if (renaming !== undefined && renaming.trim() !== filename) {
          const name = renaming.trim();
          const next = /\.pdf$/i.test(name) ? name : name + ".pdf";
          if (!name || next.startsWith(".") || /[/\\\p{Cc}]/u.test(next) || new TextEncoder().encode(next).length > 240) throw new Error("Enter a valid PDF filename.");
          requireSession(); await mutateStoredFile(activeDetails, next); requireSession();
        }
        if (update) await saveFileUpdates([{ ...update, id: activeDetails.id }], requireSession);
        if (cover !== undefined) await saveFileCover(key, activeDetails, cover, requireSession);
        requireSession();
        window.dispatchEvent(new Event("plato-catalogue-changed"));
        await onFileSaved?.();
      }
      setActiveFile(undefined); setRenaming(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save File Info.");
    } finally {
      setSaving(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !draft.title.trim()) return;
    setSaving(true);
    setError("");
    const requireSession = accountGuard();
    try {
      requireSession();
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
        checkFileCover(cover, updates.find(update => update.key === key) ?? storedFor(key), filenameFor(key));
      }
      const expectedVersion = version.current;
      const metadataRes = await request(expectedVersion === undefined ? metadataEndpoint : `${metadataEndpoint}/metadata`, {
        method: "PUT",
        body: JSON.stringify({
          ...(expectedVersion !== undefined && { expectedVersion }),
          id: work.id,
          title: draft.title.trim(),
          page_count: work.page_count ?? 0,
          goodreads_id: work.goodreads_id ?? null,
          amazon_asin: work.amazon_asin ?? null,
          introduction: draft.introduction,
          authors: draft.authors.map((author) => author.name),
          tags: draft.tags.map((value) => value.trim()).filter(Boolean),
        }),
      });
      const metadataData = await readJsonSafe<{ success?: boolean; version?: string; error?: string }>(metadataRes);
      if (!metadataRes.ok || !(metadataData?.success || metadataData?.version)) {
        throw new Error(getApiErrorMessage(metadataData, "Couldn’t save Book Info."));
      }

      version.current = metadataData.version ?? version.current;
      window.dispatchEvent(new Event("plato-catalogue-changed"));
      if (stagedLibraryFiles.length) {
        requireSession();
        const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>(`/api/personal-catalogue/logical-works/${encodeURIComponent(work.id)}/files`, {
          method: "POST", body: JSON.stringify({ fileIds: stagedLibraryFiles }),
        });
        requireSession(); library.updateCatalogue([catalogueWork]); setStagedLibraryFiles([]);
        window.dispatchEvent(new Event("plato-catalogue-changed"));
      }
      const endpoint = `/api/works/${encodeURIComponent(work.id)}/files`;
      // Persist additions before removals, so a failed upload never deletes the old edition.
      for (const file of pendingFiles) {
        requireSession();
        const form = new FormData();
        const customName = customNames.get(file);
        form.append("filename", customName ?? file.name);
        if (customName) form.append("exactFilename", "true");
        form.append("file", file);
        const response = await request(endpoint, { method: "POST", body: form, timeoutMs: 180_000 });
        const result = await readJsonSafe<{ success?: boolean; filename?: string; associationId?: string; associationVersion?: string; version?: string; error?: string }>(response);
        if (!response.ok || !result?.success || !result.filename || !result.associationId) throw new Error(getApiErrorMessage(result, `Couldn’t upload ${file.name}.`));
        const filename = result.filename;
        uploadedNames.current.set(file, filename);
        const detail = { id: result.associationId, association_version: result.associationVersion, filename, page_start: 1, page_end: null, volume_index: null, edition: null, cover_pdf_page: null, cover_url: null, cover_revision: null };
        uploadedDetails.current.set(file, detail);
        setFileDetails(current => [...current, detail]);
        const fileDraft = fileDrafts.get(file);
        if (fileDraft) setFileDrafts(current => { const next = new Map(current).set(detail.id, fileDraft); next.delete(file); return next; });
        const fileCover = fileCovers.get(file);
        if (fileCover !== undefined) setFileCovers(current => { const next = new Map(current).set(detail.id, fileCover); next.delete(file); return next; });
        setFileUrls((current) => ({ ...current, [filename]: `/files/${encodeURIComponent(filename)}` }));
        fileVersions.current = { ...fileVersions.current, [filename]: result.version ?? null };
        setFiles((current) => [...current, filename]);
        setPendingFiles((current) => current.filter((entry) => entry !== file));
        setPendingNames(current => { const next = new Map(current); next.delete(file); return next; });
        window.dispatchEvent(new Event("plato-catalogue-changed"));
      }
      await saveFileUpdates(updates.map(({ key, ...values }) => {
        const file = storedFor(key);
        if (!file) throw new Error("Couldn’t find the file for these details.");
        return { ...values, id: file.id };
      }), requireSession);
      for (const [key, cover] of coverUpdates) {
        const file = storedFor(key);
        if (!file) throw new Error("Couldn’t find the file for this cover.");
        await saveFileCover(key, file, cover, requireSession);
      }
      // Refresh the association witnesses after earlier file edits/uploads.
      let currentDetails = fileDetails;
      for (const id of removedAssociations) {
        requireSession();
        const file = fileDetails.find(entry => entry.id === id);
        const latest = currentDetails.find(entry => entry.id === id);
        if (!file || !latest || file.association_version !== latest.association_version) throw new Error("File association changed. Reopen Book Info.");
        currentDetails = await mutateStoredFile(file);
        setRemovedAssociations(current => current.filter(entry => entry !== id));
        window.dispatchEvent(new Event("plato-catalogue-changed"));
      }
      if (workCoverSelection) {
        const chosen = workCoverSelection;
        requireSession();
        let coverRes: Response;
        if (chosen.source instanceof File) {
          const form = new FormData();
          form.append("file", chosen.source);
          if (chosen.hostedPdfPage) {
            const source = chosen.hostedPdfPage.file;
            const filename = typeof source === "string" ? source : uploadedNames.current.get(source);
            if (filename && !removedFiles.includes(filename)) {
              form.append("pdfFile", filename);
              form.append("pdfPage", String(chosen.hostedPdfPage.page));
            }
          }
          coverRes = await request(`/api/works/${encodeURIComponent(work.id)}/cover`, {
            method: "POST",
            body: form,
            timeoutMs: 30_000,
          });
        } else {
          coverRes = await request(`/api/works/${encodeURIComponent(work.id)}/cover`, {
            method: "POST",
            body: JSON.stringify({ url: chosen.source }),
            timeoutMs: 30_000,
          });
        }
        const coverData = await readJsonSafe<{ success?: boolean; error?: string }>(coverRes);
        if (!coverRes.ok || !coverData?.success) {
          throw new Error(getApiErrorMessage(coverData, "Couldn’t save cover."));
        }
      }

      window.dispatchEvent(new Event("plato-catalogue-changed"));
      requireSession();
      await onSaved(Boolean(workCoverSelection));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save Book Info.");
    } finally {
      setSaving(false);
    }
  }

  if (libraryFiles) return <CatalogueLibraryFiles work={work} active={active} initialFileInfo={initialPrivateFile} openPicker={!initialPrivateFile} stagedIds={newWork ? stagedLibraryFiles : undefined} onStage={newWork ? ids => { setStagedLibraryFiles(ids); setLibraryFiles(false); } : undefined} onBack={() => { setLibraryFiles(false); setInitialPrivateFile(undefined); }} />;

  if (activeFile) {
    const { key } = activeFile;
    const filename = key instanceof File ? pendingNames.get(key) ?? activeFile.filename : renaming ?? activeFile.filename;
    const detail = fileDrafts.get(key) ?? makeFileDraft(activeDetails);
    const cover = fileCovers.get(key);
    const currentFileCover = cover === undefined
      ? activeDetails?.cover_url ? { source: activeDetails.cover_url, page: activeDetails.cover_pdf_page ?? undefined } : undefined
      : cover ? { source: cover.image, page: cover.page } : undefined;
    return <FileInfoEditor filename={filename} draft={detail} active={active}
      preview={key instanceof File ? key : fileUrls[activeFile.filename]} previewId={typeof key === "string" ? key : key.name} currentFileCover={currentFileCover}
      filenameHint={key instanceof File ? undefined : fileUrls[activeFile.filename] ? "Renaming changes the physical filename for every Work linked to this PDF." : "The PDF is unavailable. Its metadata can still be edited."}
      saving={saving} dirty={fileDrafts.has(key) || fileCovers.has(key) || (key instanceof File && pendingNames.has(key)) || (renaming !== undefined && renaming !== activeFile.filename)}
      onSave={() => void saveActiveFile()}
      onFilenameChange={key instanceof File ? next => {
        setPendingNames(current => new Map(current).set(key, next));
      } : fileUrls[activeFile.filename] ? setRenaming : undefined}
      error={error}
      onBack={() => { setActiveFile(undefined); setRenaming(undefined); setError(""); }} onChange={next => updateFile(key, next)}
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

  function fileRow(key: FileKey, filename: string, rowKey: string, remove?: () => void, details?: CatalogueFileDetails) {
    const canEdit = key instanceof File || Boolean(details);
    return <div key={rowKey} className={`catalogue-file-entry${remove ? " catalogue-file-entry--removable" : ""}`}>
      <PanelTableCell layout="stack" className={`catalogue-file-row${typeof key === "string" && !fileUrls[filename] ? " catalogue-file-row--unavailable" : ""}`} title={filename}
        subtitle={fileSummary(fileDrafts.get(key) ?? makeFileDraft(details))}
        actions={canEdit && <AppIcon name="chevron-forward" size={16} />}
        disabled={saving} onClick={canEdit ? () => { setError(""); setRenaming(undefined); setActiveFile({ key, filename }); } : undefined} />
      {remove && removeFileButton(rowKey, filename, remove)}
    </div>;
  }

  return (
    <PanelSurface as="form" className="personal-book-info catalogue-work-info" onSubmit={(event) => void save(event)}>
      <PanelHeader
        leading={<PanelNavButton direction="back" aria-label="Back" title="Back" disabled={saving} onClick={onBack} />}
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
            disabled={saving || !draft.title.trim() || (!newWork && !edited && !fileDrafts.size && !fileCovers.size)}
          />
        }
      />
      <PanelBody gap="md" className="plato-form-body">
        {error && <p role="alert">{error}</p>}
        {saving && <output aria-live="polite">Saving…</output>}
        <PanelFormField as="section" label="Files">
          <PanelGroupedTable>
            {visibleFiles.flatMap(filename => {
              const details = fileDetails.filter(file => file.filename === filename && !removedAssociations.includes(file.id));
              return details.length ? details.map(detail => fileRow(detail.id, filename, detail.id, () => {
                setRemovedAssociations(current => [...current, detail.id]);
                if (chosen?.hostedPdfPage?.file === filename && details.length === 1) setChosen(undefined);
                setEdited(true);
              }, detail)) : fileDetails.some(file => file.filename === filename) ? [] : fileRow(filename, filename, `stored:${filename}`);
            })}
            {pendingFiles.map(file => fileRow(file, pendingNames.get(file) || file.name, `pending:${file.name}`, () => {
                setPendingFiles((current) => current.filter((entry) => entry !== file)); if (chosen?.hostedPdfPage?.file === file) setChosen(undefined); setEdited(true);
            }))}
            <PanelTableCell layout="inline" className="catalogue-file-row catalogue-file-row--upload"
              icon={<span className="catalogue-file-action"><AppIcon name="upload" size={20} /></span>}
              title="Upload file" disabled={saving} onClick={() => uploadInput.current?.click()} />
            {!newWork && privateWork?.files.map(file => <PanelTableCell key={file.associationId} layout="stack" className={`catalogue-file-row${snapshot.items.some(item => item.media === "pdf" && item.sourceId === file.sourceId && item.path === file.path) ? "" : " catalogue-file-row--unavailable"}`} title={file.path.split("/").at(-1) ?? file.path}
              subtitle={["Personal Library", file.volumeIndex ? `Volume ${file.volumeIndex}` : undefined, file.editionLabel].filter(Boolean).join(" · ")} actions={<AppIcon name="chevron-forward" size={16} />}
              disabled={saving || edited || fileDrafts.size > 0 || fileCovers.size > 0} onClick={() => { setInitialPrivateFile(file); setLibraryFiles(true); }} />)}
            {newWork && stagedLibraryFiles.map(id => {
              const file = snapshot.catalogue.flatMap(entry => entry.files).find(entry => entry.fileId === id);
              return file && <PanelTableCell key={id} title={file.path.split("/").at(-1) ?? file.path} subtitle="Private library file" actions={<PanelButton variant="icon" icon="minus-circle" aria-label="Remove staged file" disabled={saving} onClick={() => setStagedLibraryFiles(current => current.filter(value => value !== id))} />} />;
            })}
            <PanelTableCell className="catalogue-file-row catalogue-file-row--upload" icon={<span className="catalogue-file-action"><AppIcon name="books-vertical" size={20} /></span>}
              title="Choose from Library" disabled={saving || (!newWork && (edited || fileDrafts.size > 0 || fileCovers.size > 0))} onClick={() => setLibraryFiles(true)} />
          </PanelGroupedTable>
          <input ref={uploadInput} type="file" accept="application/pdf,.pdf" multiple hidden disabled={saving} onChange={(event) => {
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            const invalid = selected.find((file) => !/\.pdf$/i.test(file.name) || file.size > 200 * 1024 * 1024);
            if (invalid) { setError("Choose PDF files no larger than 200 MB."); return; }
            setPendingFiles((current) => [...new Map([...current, ...selected].map((file) => [file.name, file])).values()]);
            setEdited(true); setError("");
          }} />
        </PanelFormField>
        <PanelFormFieldset disabled={saving}>
          <PanelFormField label="Title">
            <input required value={draft.title} onChange={(event) => edit("title", event.currentTarget.value)} />
          </PanelFormField>
          <PanelFormField as="div" label="Authors">
            <PanelTokenField
              items={draft.authors.map((author, index) => ({
                key: author.id ? `id:${author.id}` : `name:${author.name}:${index}`,
                label: author.name,
              }))}
              disabled={saving}
              onRemove={(index) => updateAuthors(draft.authors.filter((_, i) => i !== index))}
              onAdd={() => setActivePicker("authors")}
            />
          </PanelFormField>
          <PanelFormField as="div" label="Tags">
            <PanelTokenField
              items={draft.tags.map((tag, index) => ({
                key: `tag:${tag}:${index}`,
                label: formatTagLabel(tag),
              }))}
              disabled={saving}
              onRemove={(index) => updateTags(draft.tags.filter((_, i) => i !== index))}
              onAdd={() => setActivePicker("tags")}
            />
          </PanelFormField>
          <PanelFormField label="Introduction">
            <PanelAutoGrowTextarea
              value={draft.introduction}
              onChange={(event) => edit("introduction", event.currentTarget.value)}
            />
          </PanelFormField>
        </PanelFormFieldset>
        <PanelFormField as="section" label="Cover" aria-label="Cover">
          <BookCoverGrid
            primaryTiles={showWorkPdfCover ? [...files.filter((filename) => !removedFiles.includes(filename)).map((filename) => ({ id: `stored:${filename}`, name: filename, source: filename as string | File, preview: fileUrls[filename] })),
              ...pendingFiles.map((file) => ({ id: `pending:${file.name}`, name: pendingNames.get(file) || file.name, source: file as string | File, preview: file }))].map((entry) => {
              const selectedPage = selectedPdf?.file === entry.source || (selectedPdf?.file instanceof File && uploadedNames.current.get(selectedPdf.file) === entry.source) ? selectedPdf?.page : undefined;
              return <ReaderFilePreviewTile key={entry.id} file={{ id: entry.id, name: entry.name, preview: entry.preview, unavailable: !entry.preview }} active={active} disabled={saving}
                selected={selectedPage !== undefined} selectedPage={selectedPage} startPage={typeof entry.source === "string" ? fileDetails.find(detail => detail.filename === entry.source)?.page_start ?? 1 : Number(fileDrafts.get(entry.source)?.firstPage) || 1} pageLimit={20} showName={false}
                onSelectPage={(page, image) => { setChosen({ id: `pdf:${entry.id}:${page}`, source: image, label: `PDF page ${page}`, hostedPdfPage: { file: entry.source, page } }); setEdited(true); setError(""); }} />;
            }) : undefined}
            trailingTile={!searchingOnline && <button type="button" className="personal-book-info__cover-choice personal-book-info__cover-search"
              aria-label="Search online" title="Search online" disabled={saving || !draft.title.trim()} onClick={() => {
                setSearchingOnline(true);
                setLookupStatus("");
                setLookup({ title: draft.title.trim(), author: draft.authors[0]?.name.trim() || "" });
              }}><AppIcon name="search" size={28} /></button>}
            skeletonCount={searchingOnline ? 4 : 0}
            selected={selected}
            disabled={saving}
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
          />
          {!searchingOnline && lookupStatus && <small role="status">{lookupStatus}</small>}
        </PanelFormField>
        {googleMatches.length > 0 && (
          <section className="personal-metadata-lookup" aria-label="Google Books">
            <h3>Google Books</h3>
            <ul>
              {googleMatches.map((match) => (
                <li key={match.reference.id}>
                  <PanelButton
                    variant="text"
                    size="sm"
                    disabled={saving}
                    onClick={() => {
                      setDraft((current) => matchWork(current, match, touched.current));
                      setEdited(true);
                    }}
                  >
                    {match.work.title}
                  </PanelButton>
                  <a href={googleBookURL(match.reference.id)} target="_blank" rel="noreferrer">Open on Google Books</a>
                </li>
              ))}
            </ul>
          </section>
        )}
        {draft.reference?.provider === "google-books" && (
          <a className="personal-metadata-lookup" href={googleBookURL(draft.reference.id)} target="_blank" rel="noreferrer">
            Google Books
          </a>
        )}
        {(googleMatches.length > 0 || draft.reference?.provider === "google-books") && (
          <img className="personal-metadata-attribution" src={googleAttribution} alt="Powered by Google" referrerPolicy="no-referrer" />
        )}
      </PanelBody>
      {onOpenReader && <PanelFooter trailing={<PanelButton variant="borderless" disabled={saving || edited || fileDrafts.size > 0 || fileCovers.size > 0} onClick={onOpenReader}>Open PDF</PanelButton>} />}
    </PanelSurface>
  );
}
