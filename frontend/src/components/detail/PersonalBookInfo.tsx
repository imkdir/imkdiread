import { useEffect, useRef, useState, type FormEvent } from "react";
import { AppIcon } from "../AppIcon";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { emptyEdition, metadataProviderNames, needsCatalogueReview, personalAPI,
  type BookReference, type CatalogueFile, type CatalogueWork, type MetadataCandidate, type MetadataLookup } from "../../services/personalCatalogue";
import type { LibraryItem } from "../../services/personalLibrary";
import "./PersonalBookInfo.css";

const googleAttribution = "https://books.google.com/googlebooks/images/poweredby.png";
const referenceURL = (reference: BookReference) => reference.provider === "open-library"
  ? "https://openlibrary.org" + reference.id : "https://books.google.com/books?id=" + reference.id;

const makeDraft = (work: CatalogueWork, file?: CatalogueFile) => ({
  revision: work.revision,
  title: work.title, authors: work.authors.join("\n"), tags: work.tags.join(", "),
  description: work.description, reference: work.reference, coverUrl: work.coverUrl, edition: file?.edition ?? emptyEdition,
});

export function PersonalBookInfo({ work, file, item, onEdition, progress }: {
  work: CatalogueWork;
  file?: CatalogueFile;
  item?: LibraryItem;
  onEdition: (file: CatalogueFile) => void;
  progress?: React.ReactNode;
}) {
  const { library } = usePersonalLibrary();
  const [draft, setDraft] = useState(() => makeDraft(work, file));
  const [edited, setEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [finding, setFinding] = useState<"lookup" | "pdf">();
  const [lookup, setLookup] = useState<MetadataLookup>();
  const [lookupNote, setLookupNote] = useState("");
  const lookupRequest = useRef<AbortController | null>(null);

  useEffect(() => () => { lookupRequest.current?.abort(); }, []);

  if (draft.revision !== work.revision && !edited && !saving) {
    setDraft(makeDraft(work, file));
  }

  async function findMetadata(action: "lookup" | "pdf") {
    if (lookupRequest.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    lookupRequest.current = controller;
    setFinding(action);
    setLookup(undefined);
    setLookupNote("");
    setError("");
    try {
      if (action === "pdf" && item) {
        const { readPDFBookIdentifiers } = await import("../../services/pdfBookIdentifiers");
        const blob = await library.open(item, signal);
        const { title, author, isbn } = await readPDFBookIdentifiers(blob, signal);
        if (!title && !author && !isbn) {
          setLookupNote("No title, author, or ISBN found in this PDF.");
          return;
        }
        setDraft((current) => ({
          ...current, title: title || current.title, authors: author || current.authors,
          edition: { ...current.edition, isbn: isbn || current.edition.isbn },
        }));
        setEdited(true);
        return;
      }
      const query = new URLSearchParams({
        title: draft.title.trim(), author: draft.authors.split("\n")[0].trim(), isbn: draft.edition.isbn.trim(),
      });
      setLookup(await personalAPI<MetadataLookup>("/api/personal-catalogue/lookup?" + query, { signal, timeoutMs: 28_000 }));
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t find book metadata.");
    } finally {
      if (lookupRequest.current === controller) {
        lookupRequest.current = null;
        if (!signal.aborted) setFinding(undefined);
      }
    }
  }

  function applyMatch({ work: metadata, reference, coverUrl, edition }: MetadataCandidate) {
    setDraft((current) => ({
      ...current, title: metadata.title, authors: metadata.authors.join("\n"), tags: metadata.tags.join(", "),
      description: metadata.description || current.description,
      reference, coverUrl: reference.provider === "open-library" ? coverUrl || undefined : undefined,
      edition: edition ?? current.edition,
    }));
    setEdited(true);
    setLookup(undefined);
    setLookupNote("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || finding || !draft.title.trim()) return;
    setSaving(true);
    setError("");
    try {
      const { catalogueWork } = await personalAPI<{ catalogueWork: CatalogueWork }>("/api/personal-catalogue/works/" + work.id, {
        method: "PUT",
        body: JSON.stringify({
          revision: draft.revision,
          work: { title: draft.title, authors: draft.authors.split("\n").map((value) => value.trim()).filter(Boolean),
            tags: draft.tags.split(",").map((value) => value.trim()).filter(Boolean), description: draft.description,
            reference: draft.reference, coverUrl: draft.coverUrl },
          file: file && { sourceId: file.sourceId, path: file.path }, edition: draft.edition,
        }),
      });
      library.updateCatalogue([catalogueWork]);
      const savedFile = catalogueWork.files.find((value) => value.sourceId === file?.sourceId && value.path === file?.path);
      setDraft(makeDraft(catalogueWork, savedFile));
      setEdited(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save Book Info.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="personal-book-info" onSubmit={(event) => void save(event)}>
      <header>
        <h2>Book Info</h2>
        <button type="submit" aria-label="Save" title="Save" disabled={saving || !!finding || !draft.title.trim() || (!edited && !needsCatalogueReview(work))}>
          <AppIcon name="check" size={20} />
        </button>
      </header>
      <fieldset disabled={saving || !!finding}>
        <label>Title<input required value={draft.title} onChange={(event) => { setEdited(true); setDraft({ ...draft, title: event.currentTarget.value }); }} /></label>
        <label>Authors<textarea rows={2} value={draft.authors} onChange={(event) => { setEdited(true); setDraft({ ...draft, authors: event.currentTarget.value }); }} /></label>
        <label>Tags<input value={draft.tags} onChange={(event) => { setEdited(true); setDraft({ ...draft, tags: event.currentTarget.value }); }} /></label>
        <label>Introduction<textarea rows={4} value={draft.description} onChange={(event) => { setEdited(true); setDraft({ ...draft, description: event.currentTarget.value }); }} /></label>
      </fieldset>
      {file && (
        <fieldset disabled={saving || !!finding}>
          <legend>Edition</legend>
          {work.files.length > 1 && <label>PDF
            <select value={work.files.indexOf(file)} onChange={(event) => onEdition(work.files[Number(event.currentTarget.value)])}>
              {work.files.map((entry, index) => <option key={entry.sourceId + "/" + entry.path} value={index}>{entry.path.split("/").at(-1)}</option>)}
            </select>
          </label>}
          {(["publisher", "year", "language", "isbn"] as const).map((field) => (
            <label key={field}>{field === "isbn" ? "ISBN" : field[0].toUpperCase() + field.slice(1)}
              <input value={draft.edition[field]} onChange={(event) => {
                setEdited(true);
                setDraft({ ...draft, edition: { ...draft.edition, [field]: event.currentTarget.value } });
              }} />
            </label>
          ))}
        </fieldset>
      )}
      <section className="personal-metadata-lookup" aria-label="Book metadata search">
        <div className="personal-metadata-actions">
          <button type="button" disabled={saving || !!finding || !(draft.title.trim() || draft.edition.isbn.trim())}
            onClick={() => void findMetadata("lookup")}>Find metadata</button>
          {item && <button type="button" disabled={saving || !!finding}
            onClick={() => void findMetadata("pdf")}>Read PDF identifiers</button>}
        </div>
        {finding && <p role="status">{finding === "lookup" ? "Finding book metadata…" : "Reading PDF identifiers…"}</p>}
        {lookupNote && <p role="status">{lookupNote}</p>}
        {lookup && (
          <>
            {lookup.matches.length === 0 && lookup.unavailable.length < (lookup.googleConfigured ? 2 : 1)
              && <p role="status">No matches found. Try a different title, author, or ISBN.</p>}
            {lookup.unavailable.map((provider) => <p key={provider} role="status">{metadataProviderNames[provider]} is temporarily unavailable.</p>)}
            {!lookup.googleConfigured && <p>Google Books requires a server API key.</p>}
            {(Object.keys(metadataProviderNames) as BookReference["provider"][]).map((provider) => {
              const matches = lookup.matches.filter((match) => match.reference.provider === provider);
              if (!matches.length) return null;
              return <section key={provider} className="personal-metadata-results">
                <h3>{provider === "google-books" ? "Google Books search results" : "Open Library results"}</h3>
                <ul>
                  {matches.map((match) => (
                    <li key={match.reference.id}>
                      <button type="button" disabled={saving} onClick={() => applyMatch(match)}>
                        {match.coverUrl && <img src={match.coverUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                        <span>
                          <strong>{match.work.title}</strong>
                          <small>{[match.work.authors.join(", "), match.label ?? match.edition?.publisher].filter(Boolean).join(" · ")}</small>
                          {match.edition && <small>ISBN {match.edition.isbn}</small>}
                        </span>
                      </button>
                      <a href={referenceURL(match.reference)} target="_blank" rel="noreferrer">View on {metadataProviderNames[provider]}</a>
                    </li>
                  ))}
                </ul>
              </section>;
            })}
          </>
        )}
        {draft.reference && <a href={referenceURL(draft.reference)} target="_blank" rel="noreferrer">{metadataProviderNames[draft.reference.provider]}</a>}
        {(lookup?.googleConfigured || draft.reference?.provider === "google-books") &&
          <img className="personal-metadata-attribution" src={googleAttribution} alt="Powered by Google" referrerPolicy="no-referrer" />}
      </section>
      {draft.revision !== work.revision && edited && <button type="button" onClick={() => {
        setDraft(makeDraft(work, file)); setEdited(false); setError("");
      }}>Load latest Book Info</button>}
      {error && <p role="alert">{error}</p>}
      <output aria-live="polite">{saving ? "Saving…" : ""}</output>
      {progress}
    </form>
  );
}
