import { useEffect, useRef, useState, type FormEvent } from "react";
import { authorRecordToToken, resolveAuthors, type AuthorToken } from "../../services/authorsService";
import { pdfTitleFromPath, personalAPI, type CatalogueFile, type CatalogueWork, type MetadataCandidate, type MetadataLookup } from "../../services/personalCatalogue";
import {
  PanelAutoGrowTextarea,
  PanelBody,
  PanelButton,
  PanelFormField,
  PanelFormFieldset,
  PanelHeader,
  PanelNavButton,
  PanelSurface,
  PanelTokenField,
} from "../../ui/panel";
import { requestBody } from "../../utils/APIClient";
import { formatTagLabel } from "../../utils/tags";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { AuthorsPicker } from "./AuthorsPicker";
import { BookCoverGrid, type CoverCandidate } from "./BookCoverGrid";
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
  pageCount: work.pageCount?.toString(),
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

type PdfPreview = { number: number; image: File };

function useLegacyPdfCover(url: string | undefined, pages: PdfPreview[] | undefined) {
  const [match, setMatch] = useState<{ url: string; pages: PdfPreview[]; number?: number }>();
  useEffect(() => {
    if (!url?.startsWith("/api/") || !pages?.length) return;
    const controller = new AbortController();
    void requestBody(url, { signal: controller.signal }, async (response) => {
      if (!response.ok || response.headers.get("content-type") !== "image/jpeg") return;
      const bytes = new Uint8Array(await response.arrayBuffer());
      for (const { number, image } of pages) {
        if (image.size !== bytes.length) continue;
        const candidate = new Uint8Array(await image.arrayBuffer());
        if (candidate.every((byte, index) => byte === bytes[index])) return number;
      }
    }).then((number) => {
      if (!controller.signal.aborted) setMatch({ url, pages, number });
    }).catch(() => {});
    return () => controller.abort();
  }, [url, pages]);
  const needsCheck = Boolean(url?.startsWith("/api/") && pages?.length);
  const settled = Boolean(match && match.url === url && match.pages === pages);
  return {
    number: settled ? match?.number : undefined,
    pending: needsCheck && !settled,
  };
}

export function PersonalBookInfo({ work, active, file, pdf, pdfKey, onBack, onSaved }: {
  work: CatalogueWork;
  active: boolean;
  file?: CatalogueFile;
  pdf: { pageCount?: number; pages?: PdfPreview[]; loading: boolean; failed: boolean };
  pdfKey: string;
  onBack?: () => void;
  onSaved: () => void;
}) {
  const { library } = usePersonalLibrary();
  const path = file?.path ?? "";
  const [draft, setDraft] = useState(() => makeDraft(work, path));
  const [uploaded, setUploaded] = useState<CoverCandidate>();
  const [chosen, setChosen] = useState<CoverCandidate>();
  const [edited, setEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [openLibraryCovers, setOpenLibraryCovers] = useState<CoverCandidate[]>([]);
  const [openLibraryTags, setOpenLibraryTags] = useState<string[]>([]);
  const [catalogueMatches, setCatalogueMatches] = useState<MetadataCandidate[]>([]);
  const [googleMatches, setGoogleMatches] = useState<MetadataCandidate[]>([]);
  const [lookup, setLookup] = useState<{ title: string; author: string; isbn?: string }>();
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [lookupStatus, setLookupStatus] = useState("");
  const [activePicker, setActivePicker] = useState<"authors" | "tags" | null>(null);
  const touched = useRef(new Set<EditableField>());
  const resolvedWorkRef = useRef<string | null>(null);
  const legacyCover = useLegacyPdfCover(active && !work.coverPdfPage ? work.coverUrl : undefined, pdf.pages);
  const legacyPage = legacyCover.number;
  const pdfCovers: CoverCandidate[] = file ? (pdf.pages ?? []).map(({ number, image }) => ({
    id: `pdf:${pdfKey}:${number}`, source: image, label: `PDF page ${number}`,
    pdfPage: { sourceId: file.sourceId, path: file.path, page: number },
  })) : [];
  const savedLocation = work.coverPdfPage;
  const savedCoverMatchesCurrentFile = Boolean(savedLocation && file && savedLocation.sourceId === file.sourceId && savedLocation.path === file.path);
  const savedPage = savedLocation
    ? savedCoverMatchesCurrentFile ? savedLocation.page : undefined
    : legacyPage;
  const savedPdfCover = pdfCovers.find((cover) => cover.pdfPage?.page === savedPage);
  const waitingForSavedPdfCover = Boolean(
    file && (savedCoverMatchesCurrentFile ? pdf.loading : !savedLocation && work.coverUrl?.startsWith("/api/") && (pdf.loading || legacyCover.pending)),
  );
  const currentCover = work.coverUrl && !savedPdfCover && !waitingForSavedPdfCover
    ? { id: work.coverUrl, source: work.coverUrl, label: savedLocation
      ? `PDF page ${savedLocation.page} · ${savedLocation.path.split("/").at(-1)}` : "Current cover" }
    : undefined;
  const selected = chosen ?? savedPdfCover ?? currentCover;
  const pageCount = draft.pageCount ?? String(pdf.pageCount ?? 0);
  const hasNewPageCount = work.pageCount === undefined && pdf.pageCount !== undefined;
  const hasChanges = edited || hasNewPageCount || legacyPage !== undefined;

  if (draft.revision !== work.revision && !edited && !saving) setDraft(makeDraft(work, path));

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
        setCatalogueMatches(openMatches.filter(({ reference }) => reference.provider === "catalogue"));
        const covers = openMatches.flatMap((match) => {
          const { work, coverUrl, coverUrls } = match;
          return (coverUrls?.length ? coverUrls : [coverUrl]).filter(Boolean).map((url, index) => ({
            id: url, source: url, label: `${match.reference.provider === "catalogue" ? "Catalogue" : "Open Library"} · ${work.title}${index ? ` (${index + 1})` : ""}`, match,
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
    if (saving || !draft.title.trim()) return;
    setSaving(true);
    setError("");
    try {
      const cover = chosen?.source ?? work.coverUrl;
      const pdfOrigin = chosen ? chosen.pdfPage : legacyPage !== undefined ? savedPdfCover?.pdfPage : undefined;
      const image = cover instanceof File ? cover : !chosen && legacyPage !== undefined ? savedPdfCover?.source : undefined;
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
          pageCount: draft.pageCount !== undefined ? Number(draft.pageCount) : pdf.pageCount,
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
      library.updateCatalogue([catalogueWork]);
      setDraft(makeDraft(catalogueWork, path));
      touched.current.clear();
      setUploaded(undefined);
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
        leading={onBack ? <PanelNavButton direction="back" aria-label="Back" title="Back" onClick={onBack} /> : undefined}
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
            disabled={saving || !draft.title.trim() || !hasChanges}
          />
        }
      />
      <PanelBody gap="md" className="plato-form-body">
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
              value={draft.description}
              onChange={(event) => edit("description", event.currentTarget.value)}
            />
          </PanelFormField>
          <PanelFormField label="Pages">
            <input
              type="number"
              min={0}
              step={1}
              required
              value={pageCount}
              onChange={(event) => {
                const pageCount = event.currentTarget.value;
                setDraft((current) => ({ ...current, pageCount }));
                setEdited(true);
              }}
            />
          </PanelFormField>
        </PanelFormFieldset>
        {draft.revision !== work.revision && edited && (
          <PanelButton variant="bordered" size="sm" onClick={() => {
            setDraft(makeDraft(work, path)); touched.current.clear(); setUploaded(undefined); setChosen(undefined); setEdited(false); setError("");
          }}>Reload latest</PanelButton>
        )}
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
                setLookup({ title: draft.title.trim(), author: draft.authors[0]?.name.trim() || "", isbn: file?.edition.isbn });
              }}
            >
              Search online
            </PanelButton>
          }
        >
          <BookCoverGrid
            selected={selected}
            disabled={saving}
            skeletonCount={(pdf.loading && !pdfCovers.length ? 4 : 0) + (searchingOnline ? 4 : 0)}
            candidates={[
              ...(currentCover && !openLibraryCovers.some(({ id }) => id === currentCover.id) ? [currentCover] : []),
              ...(uploaded ? [uploaded] : []),
              ...pdfCovers,
              ...(chosen?.pdfPage && !pdfCovers.some(({ id }) => id === chosen.id) ? [chosen] : []),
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
          {pdf.failed && <small role="status">PDF previews unavailable.</small>}
        </PanelFormField>
        {catalogueMatches.length > 0 && <section className="personal-metadata-lookup" aria-label="Catalogue">
          <h3>Catalogue</h3>
          <ul>{catalogueMatches.map((match) => <li key={match.reference.id}>
            <PanelButton variant="text" size="sm" disabled={saving} onClick={() => {
              setDraft((current) => matchWork(current, match, touched.current));
              if (match.coverUrl) setChosen({ id: match.coverUrl, source: match.coverUrl, label: `Catalogue · ${match.work.title}`, match });
              else setChosen(undefined);
              setEdited(true);
            }}>{match.work.title}</PanelButton>
          </li>)}</ul>
        </section>}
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
