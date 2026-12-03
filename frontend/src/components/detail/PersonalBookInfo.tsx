import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { needsCatalogueReview, pdfTitleFromPath, personalAPI, type CatalogueFile, type CatalogueWork, type MetadataCandidate, type MetadataLookup } from "../../services/personalCatalogue";
import { PanelBody, PanelButton, PanelHeader, PanelNavButton, PanelSurface } from "../../ui/panel";
import { requestBody } from "../../utils/APIClient";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { BookCoverGrid, type CoverCandidate } from "./BookCoverGrid";
import "./PersonalBookInfo.css";

const googleAttribution = "https://books.google.com/googlebooks/images/poweredby.png";
const googleBookURL = (id: string) => "https://books.google.com/books?id=" + id;

const makeDraft = (work: CatalogueWork, path: string) => ({
  revision: work.revision,
  title: (needsCatalogueReview(work) && pdfTitleFromPath(path)) || work.title,
  pageCount: work.pageCount?.toString(),
  authors: work.authors.join("\n"), tags: work.tags.join(", "),
  description: work.description, reference: work.reference,
});
type Draft = ReturnType<typeof makeDraft>;
type EditableField = "title" | "authors" | "tags" | "description";

function matchWork(current: Draft, match: MetadataCandidate, touched: ReadonlySet<EditableField>) {
  const { work, reference } = match;
  return {
    ...current,
    title: touched.has("title") ? current.title : work.title || current.title,
    authors: touched.has("authors") ? current.authors : work.authors.join("\n") || current.authors,
    tags: touched.has("tags") ? current.tags : work.tags.join(", ") || current.tags,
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
  return match && match.url === url && match.pages === pages ? match.number : undefined;
}

export function PersonalBookInfo({ work, active, file, fileControls, pdf, pdfKey, onBack, onSaved }: {
  work: CatalogueWork;
  active: boolean;
  file?: CatalogueFile;
  fileControls: ReactNode;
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
  const [googleMatches, setGoogleMatches] = useState<MetadataCandidate[]>([]);
  const [lookup, setLookup] = useState<{ title: string; author: string; isbn?: string }>();
  const [lookupStatus, setLookupStatus] = useState("");
  const touched = useRef(new Set<EditableField>());
  const legacyPage = useLegacyPdfCover(active && !work.coverPdfPage ? work.coverUrl : undefined, pdf.pages);
  const pdfCovers: CoverCandidate[] = file ? (pdf.pages ?? []).map(({ number, image }) => ({
    id: `pdf:${pdfKey}:${number}`, source: image, label: `PDF page ${number}`,
    pdfPage: { sourceId: file.sourceId, path: file.path, page: number },
  })) : [];
  const savedLocation = work.coverPdfPage;
  const savedPage = savedLocation
    ? file && savedLocation.sourceId === file.sourceId && savedLocation.path === file.path ? savedLocation.page : undefined
    : legacyPage;
  const savedPdfCover = pdfCovers.find((cover) => cover.pdfPage?.page === savedPage);
  const currentCover = work.coverUrl && !savedPdfCover
    ? { id: work.coverUrl, source: work.coverUrl, label: savedLocation
      ? `PDF page ${savedLocation.page} · ${savedLocation.path.split("/").at(-1)}` : "Current cover" }
    : undefined;
  const selected = chosen ?? savedPdfCover ?? currentCover;
  const pageCount = draft.pageCount ?? String(pdf.pageCount ?? 0);
  const hasNewPageCount = work.pageCount === undefined && pdf.pageCount !== undefined;
  const hasChanges = edited || hasNewPageCount || legacyPage !== undefined || needsCatalogueReview(work);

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
        const openMatches = result.matches.filter(({ reference }) => reference.provider === "open-library");
        const covers = openMatches.flatMap((match) => {
          const { work, coverUrl, coverUrls } = match;
          return (coverUrls?.length ? coverUrls : [coverUrl]).filter(Boolean).map((url, index) => ({
            id: url, source: url, label: `Open Library · ${work.title}${index ? ` (${index + 1})` : ""}`, match,
          }));
        });
        const google = result.matches.filter(({ reference }) => reference.provider === "google-books");
        setOpenLibraryCovers(covers);
        setGoogleMatches(google);
        setLookupStatus(covers.length || google.length ? "" : result.unavailable.length
          ? "Online search is unavailable." : "No online covers or book details found.");
      } catch {
        if (!controller.signal.aborted) setLookupStatus("Couldn’t search online. Try again.");
      } finally {
        if (!controller.signal.aborted) setLookup(undefined);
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
          title: draft.title, authors: draft.authors.split("\n").map((value) => value.trim()).filter(Boolean),
          tags: draft.tags.split(",").map((value) => value.trim()).filter(Boolean), description: draft.description,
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

  return (
    <PanelSurface as="form" className="personal-book-info" onSubmit={(event) => void save(event)}>
      <PanelHeader
        leading={onBack ? <PanelNavButton direction="back" aria-label="Back" title="Back" onClick={onBack} /> : undefined}
        title="Book Info"
        trailing={
          <PanelButton
            type="submit"
            variant="icon"
            icon="check"
            iconSize={20}
            aria-label="Save"
            title="Save"
            disabled={saving || !draft.title.trim() || !hasChanges}
          />
        }
      />
      <PanelBody gap="md" className="personal-book-info__fields">
        <fieldset disabled={saving}>
          <label><span>Title</span><input required value={draft.title} onChange={(event) => edit("title", event.currentTarget.value)} /></label>
          <label><span>Authors</span><textarea rows={2} value={draft.authors} onChange={(event) => edit("authors", event.currentTarget.value)} /></label>
          <label><span>Tags</span><input value={draft.tags} onChange={(event) => edit("tags", event.currentTarget.value)} /></label>
          <label><span>Introduction</span><textarea rows={4} value={draft.description} onChange={(event) => edit("description", event.currentTarget.value)} /></label>
          <label><span>Pages</span><input type="number" min={0} step={1} required value={pageCount}
            onChange={(event) => {
              const pageCount = event.currentTarget.value;
              setDraft((current) => ({ ...current, pageCount }));
              setEdited(true);
            }} /></label>
          {fileControls}
        </fieldset>
        {draft.revision !== work.revision && edited && (
          <PanelButton variant="bordered" size="sm" onClick={() => {
            setDraft(makeDraft(work, path)); touched.current.clear(); setUploaded(undefined); setChosen(undefined); setEdited(false); setError("");
          }}>Load latest Book Info</PanelButton>
        )}
        {error && <p role="alert">{error}</p>}
        {saving && <output aria-live="polite">Saving…</output>}
        <section className="personal-book-info__cover-field" aria-label="Cover">
          <div className="personal-book-info__cover-heading">
            <span className="personal-book-info__field-label">Cover</span>
            <PanelButton size="sm" variant="text" disabled={saving || !draft.title.trim() || lookupStatus === "Searching online…"} onClick={() => {
              setLookupStatus("Searching online…");
              setLookup({ title: draft.title.trim(), author: draft.authors.split("\n")[0]?.trim() || "", isbn: file?.edition.isbn });
            }}>Search online</PanelButton>
          </div>
          <BookCoverGrid selected={selected} disabled={saving} candidates={[
            ...(currentCover && !openLibraryCovers.some(({ id }) => id === currentCover.id) ? [currentCover] : []),
            ...(uploaded ? [uploaded] : []),
            ...pdfCovers,
            ...(chosen?.pdfPage && !pdfCovers.some(({ id }) => id === chosen.id) ? [chosen] : []),
            ...openLibraryCovers,
          ]} onSelect={(candidate) => {
            if (candidate.id === selected?.id && !candidate.match) return;
            setChosen(candidate);
            const match = candidate.match;
            if (match) setDraft((current) => matchWork(current, match, touched.current));
            setEdited(true);
            setError("");
          }} onUpload={(file) => {
            if (file.size > 6 * 1024 * 1024) {
              setError("Choose a cover smaller than 6 MB.");
              return;
            }
            const upload = { id: "upload", source: file, label: "Uploaded cover" };
            setUploaded(upload);
            setChosen(upload);
            setEdited(true);
            setError("");
          }} />
          {lookupStatus && <small role="status">{lookupStatus}</small>}
          {pdf.loading && <small role="status">Preparing PDF page previews…</small>}
          {pdf.failed && <small role="status">Some PDF page previews are unavailable.</small>}
        </section>
        {googleMatches.length > 0 && <section className="personal-metadata-lookup" aria-label="Google Books search results">
          <h3>Google Books search results</h3>
          <ul>
            {googleMatches.map((match) => (
              <li key={match.reference.id}>
                <PanelButton variant="text" size="sm" disabled={saving} onClick={() => {
                  setDraft((current) => matchWork(current, match, touched.current));
                  setEdited(true);
                }}>{match.work.title}</PanelButton>
                <a href={googleBookURL(match.reference.id)} target="_blank" rel="noreferrer">View on Google Books</a>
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
