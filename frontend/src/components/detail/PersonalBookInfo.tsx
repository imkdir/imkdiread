import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { needsCatalogueReview, personalAPI, type CatalogueWork, type MetadataCandidate, type MetadataLookup } from "../../services/personalCatalogue";
import { personalBookFile, type LibraryItem } from "../../services/personalLibrary";
import { PanelBody, PanelButton, PanelHeader, PanelImageUpload, PanelNavButton, PanelSurface } from "../../ui/panel";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import "./PersonalBookInfo.css";

const googleAttribution = "https://books.google.com/googlebooks/images/poweredby.png";
const googleBookURL = (id: string) => "https://books.google.com/books?id=" + id;
const imageTypes = "image/png,image/jpeg,image/webp";

const makeDraft = (work: CatalogueWork) => ({
  revision: work.revision,
  title: work.title, authors: work.authors.join("\n"), tags: work.tags.join(", "),
  description: work.description, reference: work.reference, coverUrl: work.coverUrl,
});
type Draft = ReturnType<typeof makeDraft>;
type EditableField = "title" | "authors" | "tags" | "description";

function matchWork(current: Draft, match: MetadataCandidate, touched: ReadonlySet<EditableField>) {
  const { work, reference, coverUrl } = match;
  return {
    ...current,
    title: touched.has("title") ? current.title : work.title || current.title,
    authors: touched.has("authors") ? current.authors : work.authors.join("\n") || current.authors,
    tags: touched.has("tags") ? current.tags : work.tags.join(", ") || current.tags,
    description: touched.has("description") ? current.description : work.description || current.description,
    coverUrl: current.coverUrl || (reference.provider === "open-library" ? coverUrl || undefined : undefined),
    reference,
  };
}

function PageField({ item, page }: { item: LibraryItem; page: number }) {
  const { library } = usePersonalLibrary();
  const [error, setError] = useState("");
  return (
    <label><span>Page</span>
      <input key={page} type="number" min={1} defaultValue={page} name="pdfPage"
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => {
          const input = event.currentTarget;
          const value = Number(input.value);
          if (value === page || !Number.isSafeInteger(value) || value < 1) {
            input.value = String(page);
            return;
          }
          try {
            library.recordReading(item, value);
            setError("");
          } catch {
            input.value = String(page);
            setError("Couldn’t save the reading page.");
          }
        }} />
      {error && <small role="alert">{error}</small>}
    </label>
  );
}

export function PersonalBookInfo({ work, active, onBack, onSaved }: {
  work: CatalogueWork;
  active: boolean;
  onBack?: () => void;
  onSaved: () => void;
}) {
  const { library, snapshot } = usePersonalLibrary();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const { file, key, item } = personalBookFile(work, snapshot.items, params);
  const [draft, setDraft] = useState(() => makeDraft(work));
  const [cover, setCover] = useState<File>();
  const [edited, setEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [googleMatches, setGoogleMatches] = useState<MetadataCandidate[]>([]);
  const touched = useRef(new Set<EditableField>());
  const lookupCompleted = useRef(false);
  const shouldLookup = active && !saving && needsCatalogueReview(work) && !work.reference;
  const title = work.title.trim();
  const author = work.authors[0]?.trim() || "";

  if (draft.revision !== work.revision && !edited && !saving) setDraft(makeDraft(work));

  useEffect(() => {
    if (!shouldLookup || !title || lookupCompleted.current) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const query = new URLSearchParams({ title, author });
        const result = await personalAPI<MetadataLookup>("/api/personal-catalogue/lookup?" + query, {
          signal: controller.signal, timeoutMs: 28_000,
        });
        if (controller.signal.aborted) return;
        lookupCompleted.current = true;
        const match = result.matches.find(({ reference }) => reference.provider === "open-library" && reference.id.startsWith("/works/"));
        if (match) {
          setDraft((current) => matchWork(current, match, touched.current));
          setEdited(true);
        }
        setGoogleMatches(result.matches.filter(({ reference }) => reference.provider === "google-books"));
      } catch { /* Manual editing remains available when providers are unavailable. */ }
    }, 850);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [shouldLookup, title, author]);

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
      const metadata = JSON.stringify({
        revision: draft.revision,
        work: {
          title: draft.title, authors: draft.authors.split("\n").map((value) => value.trim()).filter(Boolean),
          tags: draft.tags.split(",").map((value) => value.trim()).filter(Boolean), description: draft.description,
          reference: draft.reference, coverUrl: draft.coverUrl,
        },
      });
      let body: string | FormData = metadata;
      if (cover) {
        body = new FormData();
        body.append("metadata", metadata);
        body.append("file", cover);
      }
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>("/api/personal-catalogue/works/" + work.id, {
        method: "PUT", body, timeoutMs: cover ? 30_000 : undefined,
      });
      library.updateCatalogue([catalogueWork]);
      setDraft(makeDraft(catalogueWork));
      touched.current.clear();
      setCover(undefined);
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
            disabled={saving || !draft.title.trim() || (!edited && !needsCatalogueReview(work))}
          />
        }
      />
      <PanelBody gap="md" className="personal-book-info__fields">
        <fieldset disabled={saving}>
          <label><span>Title</span><input required value={draft.title} onChange={(event) => edit("title", event.currentTarget.value)} /></label>
          <label><span>Authors</span><textarea rows={2} value={draft.authors} onChange={(event) => edit("authors", event.currentTarget.value)} /></label>
          <label><span>Tags</span><input value={draft.tags} onChange={(event) => edit("tags", event.currentTarget.value)} /></label>
          <label><span>Introduction</span><textarea rows={4} value={draft.description} onChange={(event) => edit("description", event.currentTarget.value)} /></label>
          {file && work.files.length > 1 && <label><span>PDF</span>
            <select value={work.files.indexOf(file)} onChange={(event) => {
              const next = work.files[Number(event.currentTarget.value)];
              setParams(new URLSearchParams({ location: next.sourceId, file: next.path }), { replace: true, state: location.state });
            }}>
              {work.files.map((entry, index) => <option key={entry.sourceId + "/" + entry.path} value={index}>{entry.path.split("/").at(-1)}</option>)}
            </select>
          </label>}
          {item && <PageField key={key} item={item} page={snapshot.preferences.reading[key]?.page ?? 1} />}
        </fieldset>
        {googleMatches.length > 0 && <section className="personal-metadata-lookup" aria-label="Google Books search results">
          <h3>Google Books search results</h3>
          <ul>
            {googleMatches.map((match) => (
              <li key={match.reference.id}>
                <PanelButton variant="text" size="sm" disabled={saving} onClick={() => {
                  setDraft((current) => matchWork(current, match, new Set()));
                  setEdited(true);
                  setGoogleMatches([]);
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
        {draft.revision !== work.revision && edited && (
          <PanelButton variant="bordered" size="sm" onClick={() => {
            setDraft(makeDraft(work)); touched.current.clear(); setCover(undefined); setEdited(false); setError("");
          }}>Load latest Book Info</PanelButton>
        )}
        {error && <p role="alert">{error}</p>}
        {saving && <output aria-live="polite">Saving…</output>}
        <div className="personal-book-info__cover-field">
          <span className="personal-book-info__field-label">Cover</span>
          <PanelImageUpload
            shape="cover"
            source={cover || draft.coverUrl}
            accept={imageTypes}
            aria-label="Upload cover"
            title="Click to upload cover"
            disabled={saving}
            onSelect={(file) => {
              if (file.size > 6 * 1024 * 1024) {
                setError("Choose a cover smaller than 6 MB.");
                return;
              }
              setCover(file);
              setEdited(true);
              setError("");
            }}
          />
        </div>
      </PanelBody>
    </PanelSurface>
  );
}
