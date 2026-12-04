import { useEffect, useRef, useState, type FormEvent } from "react";
import { authorRecordToToken, resolveAuthors, type AuthorToken } from "../../services/authorsService";
import { personalAPI, type MetadataCandidate, type MetadataLookup } from "../../services/personalCatalogue";
import type { Work } from "../../types";
import {
  PanelAutoGrowTextarea,
  PanelBody,
  PanelButton,
  PanelFormField,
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
import { ReaderFilePreviewTile } from "./ReaderFiles";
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
    pageOne: String(work.page_one ?? 1),
    pageCount: String(work.page_count ?? 0),
    authors: tokensFromWork(work),
    tags: work.tags ?? [],
    introduction: work.introduction ?? "",
    reference: undefined as MetadataCandidate["reference"] | undefined,
  };
}

type Draft = ReturnType<typeof makeDraft>;
type EditableField = "title" | "authors" | "tags" | "introduction";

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
}: {
  work: Work;
  active: boolean;
  newWork?: boolean;
  onBack: () => void;
  onSaved: (coverUpdated: boolean) => Promise<void> | void;
}) {
  const version = useRef<string | null | undefined>(newWork ? null : work.metadata_version);
  const uploadedNames = useRef(new Map<File, string>());
  const [fileUrls, setFileUrls] = useState(work.files ?? {});
  const [files, setFiles] = useState(() => Object.keys(work.files ?? {}));
  const fileVersions = useRef(work.file_versions ?? {});
  const [removedFiles, setRemovedFiles] = useState<string[]>([]);
  const [armedRemoval, setArmedRemoval] = useState<string>();
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const uploadInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(() => makeDraft(work));
  const [uploaded, setUploaded] = useState<CoverCandidate>();
  const [chosen, setChosen] = useState<CoverCandidate>();
  const [edited, setEdited] = useState(false);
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

  function removeFileButton(key: string, filename: string, remove: () => void) {
    const armed = armedRemoval === key;
    return <PanelButton variant="icon" icon="minus-circle" size="sm" iconSize={20}
      className={`catalogue-file-action catalogue-file-remove${armed ? " is-armed" : ""}`} tone={armed ? "danger" : "default"}
      aria-label={armed ? `Confirm removal of ${filename}` : `Remove ${filename}`}
      aria-pressed={armed} title={armed ? "Click again to remove" : "Remove file"} disabled={saving}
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
  const selectedPdf = chosen ? chosen.hostedPdfPage : work.cover_pdf_file && work.cover_pdf_page ? { file: work.cover_pdf_file, page: work.cover_pdf_page } : undefined;
  const pageOne = Math.max(1, Math.trunc(Number(draft.pageOne)) || 1);
  const selectedInWindow = selectedPdf && selectedPdf.page >= pageOne && selectedPdf.page < pageOne + 20 && (typeof selectedPdf.file === "string" ? files.includes(selectedPdf.file) && !removedFiles.includes(selectedPdf.file) : pendingFiles.includes(selectedPdf.file) || uploadedNames.current.has(selectedPdf.file));
  const selected = selectedInWindow ? undefined : chosen ?? currentCover;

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

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !draft.title.trim()) return;
    setSaving(true);
    setError("");
    const token = localStorage.getItem("token");
    const requireSession = () => { if (localStorage.getItem("token") !== token) throw new Error("Account changed. Reopen Book Info."); };
    try {
      requireSession();
      const metadataEndpoint = `/api/works/${encodeURIComponent(work.id)}`;
      const expectedVersion = version.current;
      const metadataRes = await request(expectedVersion === undefined ? metadataEndpoint : `${metadataEndpoint}/metadata`, {
        method: "PUT",
        body: JSON.stringify({
          ...(expectedVersion !== undefined && { expectedVersion }),
          id: work.id,
          title: draft.title.trim(),
          page_one: Number(draft.pageOne),
          page_count: Number(draft.pageCount) || 0,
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
      const endpoint = `/api/works/${encodeURIComponent(work.id)}/files`;
      // Persist additions before removals, so a failed upload never deletes the old edition.
      for (const file of pendingFiles) {
        requireSession();
        const form = new FormData();
        form.append("filename", file.name);
        form.append("file", file);
        const response = await request(endpoint, { method: "POST", body: form, timeoutMs: 180_000 });
        const result = await readJsonSafe<{ success?: boolean; filename?: string; version?: string; error?: string }>(response);
        if (!response.ok || !result?.success || !result.filename) throw new Error(getApiErrorMessage(result, `Couldn’t upload ${file.name}.`));
        const filename = result.filename;
        uploadedNames.current.set(file, filename);
        setFileUrls((current) => ({ ...current, [filename]: `/files/${encodeURIComponent(filename)}` }));
        fileVersions.current = { ...fileVersions.current, [filename]: result.version ?? null };
        setFiles((current) => [...current, filename]);
        setPendingFiles((current) => current.filter((entry) => entry !== file));
        window.dispatchEvent(new Event("plato-catalogue-changed"));
      }
      for (const filename of removedFiles) {
        requireSession();
        const response = await request(`${endpoint}/${encodeURIComponent(filename)}`, { method: "DELETE", body: JSON.stringify({ expectedVersion: fileVersions.current[filename] }) });
        const result = await readJsonSafe<{ success?: boolean; error?: string }>(response);
        if (!response.ok || !result?.success) throw new Error(getApiErrorMessage(result, `Couldn’t remove ${filename}.`));
        setFiles((current) => current.filter((entry) => entry !== filename));
        setRemovedFiles((current) => current.filter((entry) => entry !== filename));
        window.dispatchEvent(new Event("plato-catalogue-changed"));
      }
      if (chosen) {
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
      await onSaved(Boolean(chosen));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save Book Info.");
    } finally {
      setSaving(false);
    }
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
            disabled={saving || !draft.title.trim() || (!newWork && !edited)}
          />
        }
      />
      <PanelBody gap="md" className="plato-form-body">
        <PanelFormField as="section" label="Files">
          <PanelGroupedTable>
            {files.filter((filename) => !removedFiles.includes(filename)).map((filename) => <PanelTableCell key={filename} layout="inline" className="catalogue-file-row" title={filename}
              icon={removeFileButton(`stored:${filename}`, filename, () => {
                setRemovedFiles((current) => [...current, filename]); if (chosen?.hostedPdfPage?.file === filename) setChosen(undefined); setEdited(true);
              })} />)}
            {pendingFiles.map((file) => <PanelTableCell key={`pending:${file.name}`} layout="inline" className="catalogue-file-row" title={file.name}
              icon={removeFileButton(`pending:${file.name}`, file.name, () => {
                setPendingFiles((current) => current.filter((entry) => entry !== file)); if (chosen?.hostedPdfPage?.file === file) setChosen(undefined); setEdited(true);
              })} />)}
            <PanelTableCell layout="inline" className="catalogue-file-row catalogue-file-row--upload"
              icon={<span className="catalogue-file-action"><AppIcon name="plus" size={20} /></span>}
              title="Upload file" disabled={saving} onClick={() => uploadInput.current?.click()} />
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
          <div className="book-info-page-fields">
          <PanelFormField label="Page one"><input type="number" min={1} step={1} required value={draft.pageOne} onChange={(event) => { const value = event.currentTarget.value; setDraft((current) => ({ ...current, pageOne: value }));
            const start = Number(value); if (Number.isSafeInteger(start) && start > 0 && chosen?.hostedPdfPage && (chosen.hostedPdfPage.page < start || chosen.hostedPdfPage.page >= start + 20)) setChosen(undefined);
            setEdited(true); }} /></PanelFormField>
          <PanelFormField label="Page count">
            <input
              type="number"
              min={0}
              step={1}
              required
              value={draft.pageCount}
              onChange={(event) => {
                const pageCount = event.currentTarget.value;
                setDraft((current) => ({ ...current, pageCount }));
                setEdited(true);
              }}
            />
          </PanelFormField></div>
        </PanelFormFieldset>
        {error && <p role="alert">{error}</p>}
        {saving && <output aria-live="polite">Saving…</output>}
        <PanelFormField
          as="section"
          label="Cover"
          aria-label="Cover"
          action={
            <PanelButton
              size="sm"
              variant="text"
              disabled={saving || !draft.title.trim() || searchingOnline}
              onClick={() => {
                setSearchingOnline(true);
                setLookupStatus("");
                setLookup({ title: draft.title.trim(), author: draft.authors[0]?.name.trim() || "" });
              }}
            >
              Search online
            </PanelButton>
          }
        >
          {(files.some((filename) => !removedFiles.includes(filename)) || pendingFiles.length > 0) && <div className="reader-files-grid" role="group" aria-label="PDF cover pages">
            {[...files.filter((filename) => !removedFiles.includes(filename)).map((filename) => ({ id: `stored:${filename}`, name: filename, source: filename as string | File, preview: fileUrls[filename] })),
              ...pendingFiles.map((file) => ({ id: `pending:${file.name}`, name: file.name, source: file as string | File, preview: file }))].map((entry) => {
              const selectedPage = selectedPdf?.file === entry.source || (selectedPdf?.file instanceof File && uploadedNames.current.get(selectedPdf.file) === entry.source) ? selectedPdf?.page : undefined;
              return <ReaderFilePreviewTile key={entry.id} file={{ id: entry.id, name: entry.name, preview: entry.preview, unavailable: !entry.preview }} active={active} disabled={saving}
                selected={selectedPage !== undefined} selectedPage={selectedPage} startPage={pageOne} pageLimit={20}
                onSelectPage={(page, image) => { setChosen({ id: `pdf:${entry.id}:${page}`, source: image, label: `PDF page ${page}`, hostedPdfPage: { file: entry.source, page } }); setEdited(true); setError(""); }} />;
            })}
          </div>}
          <BookCoverGrid
            skeletonCount={searchingOnline ? 4 : 0}
            selected={selected}
            disabled={saving}
            candidates={[
              ...(currentCover && !openLibraryCovers.some(({ id }) => id === currentCover.id) ? [currentCover] : []),
              ...(uploaded ? [uploaded] : []),
              ...openLibraryCovers,
            ]}
            onSelect={(candidate) => {
              if (candidate.id === selected?.id && !candidate.match) return;
              setChosen(candidate);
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
              setUploaded(upload);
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
    </PanelSurface>
  );
}
