import { useEffect, useRef, useState, type FormEvent } from "react";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import {
  emptyEdition, findCatalogueWork, personalAPI,
  type EditionMetadata, type MetadataSuggestion,
} from "../services/personalCatalogue";
import type { LibraryItem } from "../services/personalLibrary";

const split = (value: string) => value.split(/[,\n]+/).map((part) => part.trim()).filter(Boolean);

export function CatalogueMetadataEditor({ item, onClose }: { item: LibraryItem; onClose: () => void }) {
  const { library, snapshot } = usePersonalLibrary();
  const [current] = useState(() => findCatalogueWork(snapshot.catalogue, item));
  const currentFile = current?.files.find((file) => file.sourceId === item.sourceId && file.path === item.path);
  const [draft, setDraft] = useState(() => ({
    title: current?.title ?? item.title,
    authors: current?.authors.join("\n") ?? "",
    tags: current?.tags.join(", ") ?? "",
    description: current?.description ?? "",
  }));
  const [edition, setEdition] = useState<EditionMetadata>(currentFile?.edition ?? emptyEdition);
  const [existing, setExisting] = useState("");
  const [usedGemini, setUsedGemini] = useState(false);
  const [status, setStatus] = useState<"working" | "saving">();
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const task = useRef<AbortController>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      task.current?.abort();
      element?.close();
    };
  }, []);

  function change(field: keyof typeof draft, value: string) {
    setDraft((previous) => ({ ...previous, [field]: value }));
  }

  async function suggest() {
    setStatus("working");
    setError("");
    const controller = new AbortController();
    task.current = controller;
    const signal = controller.signal;
    try {
      const file = await library.open(item, signal);
      const { readPDFEvidence } = await import("../services/pdfEvidence");
      const evidence = await readPDFEvidence(file, item.path.split("/").at(-1)!, signal);
      const suggestion = await personalAPI<MetadataSuggestion>("/api/personal-catalogue/suggest", {
        method: "POST", body: JSON.stringify(evidence), timeoutMs: 65_000, signal,
      });
      signal.throwIfAborted();
      setDraft((previous) => ({
        title: suggestion.work.title || previous.title,
        authors: suggestion.work.authors.length ? suggestion.work.authors.join("\n") : previous.authors,
        tags: suggestion.work.tags.length ? suggestion.work.tags.join(", ") : previous.tags,
        description: suggestion.work.description || previous.description,
      }));
      setEdition((previous) => ({
        publisher: suggestion.edition.publisher || previous.publisher,
        year: suggestion.edition.year || previous.year,
        language: suggestion.edition.language || previous.language,
        isbn: suggestion.edition.isbn || previous.isbn,
      }));
      setUsedGemini(true);
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t suggest metadata.");
    } finally {
      if (!signal.aborted) setStatus(undefined);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("saving");
    setError("");
    const controller = new AbortController();
    task.current = controller;
    const signal = controller.signal;
    const file = { sourceId: item.sourceId, path: item.path };
    const work = { ...draft, authors: draft.authors.split("\n").map((author) => author.trim()).filter(Boolean), tags: split(draft.tags) };
    try {
      if (current) {
        await personalAPI("/api/personal-catalogue/works/" + current.id, {
          method: "PUT", body: JSON.stringify({ work, edition, file, revision: current.revision }), signal,
        });
      } else {
        await personalAPI("/api/personal-catalogue/files", {
          method: "POST", body: JSON.stringify({ ...file, work, edition, workId: existing || undefined, suggested: usedGemini }), signal,
        });
      }
      await library.loadCatalogue(signal);
      if (!signal.aborted) onClose();
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t save to the catalogue.");
    } finally {
      if (!signal.aborted) setStatus(undefined);
    }
  }

  return (
    <dialog ref={dialog} className="personal-media__viewer catalogue-editor" aria-labelledby="catalogue-editor-title"
      onCancel={onClose} onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
      <header><h2 id="catalogue-editor-title">{current ? "Edit work" : "Catalogue this PDF"}</h2></header>
      <p className="catalogue-editor__file">{item.path}</p>
      <form onSubmit={(event) => void save(event)}>
        {!current && snapshot.catalogue.length > 0 && (
          <label>Work<select value={existing} disabled={Boolean(status)} onChange={(event) => setExisting(event.currentTarget.value)}>
            <option value="">Create a new work</option>
            {snapshot.catalogue.map((entry) => <option value={entry.id} key={entry.id}>{entry.title}</option>)}
          </select></label>
        )}
        <div className="catalogue-editor__suggest">
          <button type="button" disabled={Boolean(status)} onClick={() => void suggest()}>
            {status === "working" ? "Reading the opening pages…" : "Suggest with Gemini"}
          </button>
          <p>Gemini receives the filename and a sample of the opening pages. Review its suggestions before saving.</p>
        </div>
        {status === "working" && <p role="status">Preparing metadata suggestions…</p>}
        {usedGemini && <p role="status">Gemini suggestions are ready to review.</p>}
        {!existing && (
          <fieldset disabled={Boolean(status)}>
            <label>Title<input required maxLength={240} value={draft.title} onChange={(event) => change("title", event.currentTarget.value)} /></label>
            <label>Authors<textarea placeholder="One per line" rows={2} value={draft.authors} onChange={(event) => change("authors", event.currentTarget.value)} /></label>
            <label>Tags<input value={draft.tags} onChange={(event) => change("tags", event.currentTarget.value)} /></label>
            <label>Description<textarea rows={3} maxLength={2400} value={draft.description} onChange={(event) => change("description", event.currentTarget.value)} /></label>
          </fieldset>
        )}
        <fieldset disabled={Boolean(status)} className="catalogue-editor__edition">
          <legend>Edition</legend>
          {(["publisher", "year", "language", "isbn"] as const).map((field) => (
            <label key={field}>{field === "isbn" ? "ISBN" : field[0].toUpperCase() + field.slice(1)}
              <input value={edition[field]} onChange={(event) => {
                const value = event.currentTarget.value;
                setEdition((previous) => ({ ...previous, [field]: value }));
              }} />
            </label>
          ))}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={Boolean(status) || (!existing && !draft.title.trim())}>{status === "saving" ? "Saving…" : "Save to Catalogue"}</button>
        </footer>
      </form>
    </dialog>
  );
}
