import { useAuth } from "../AuthContext";
import { usePresentationQuery } from "../../hooks/usePresentationQuery";
import { invalidateQueries, queryRevision } from "../../application/queryInvalidation";
import { acquireMutationResources, sharedQueryResource, workBibliography } from "../../application/mutationAdmission";
import { isCurrentAccountScope } from "../../application/accountScope";
import { reconcileGenreSuggestions, recordGenreEdit, type GenreEdit } from "../../application/genreEdits";
import { useRef, useState, useSyncExternalStore } from "react";
import { personalAPI } from "../../services/personalCatalogue";
import {
  PanelButton,
  PanelTableCell,
  PanelTableSkeleton,
  PanelHeader,
  PanelIssue,
  PanelNavButton,
  PanelSurface,
} from "../../ui/panel";
import { ConfirmAction } from "../../ui/panel/PanelConfirmation";
import { formatTagLabel } from "../../utils/tags";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { PickerRow, SearchablePickerBody } from "../../ui/picker";
import "./TagsPicker.css";

const genreKey = (tag: string) => tag.trim().toLowerCase();
const editableGenres = (tags: string[]) => tags.filter(tag => tag.trim() && !genreKey(tag).startsWith("genre:"));
type Rename = { tag: string; value: string };
const focusGenreInput = (input: HTMLInputElement | null) => { input?.focus({ preventScroll: true }); };

export function TagsPicker({
  selected,
  suggestedTags = [],
  onToggle,
  onBack,
  workVersion,
}: {
  selected: string[];
  suggestedTags?: string[];
  onToggle: (tag: string) => void;
  onBack: () => void;
  workVersion?: () => { id: string; version: string } | undefined;
}) {
  const { snapshot } = usePersonalLibrary();
  const { scope, user } = useAuth();
  const dependency = queryRevision(scope, "personalCatalogue");
  const revision = useSyncExternalStore(dependency.subscribe, dependency.getSnapshot);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState("");
  const [dismissed, setDismissed] = useState<unknown>();
  const [editing, setEditing] = useState(false);
  const [rename, setRename] = useState<Rename>();
  const cancelRename = useRef(false);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [mutationError, setMutationError] = useState("");
  const canEdit = user?.role === "admin";
  const manage = canEdit && editing;
  const result = usePresentationQuery(scope, JSON.stringify(["genre-picker", revision]), !manage,
    signal => personalAPI<{ tags: string[]; catalogueTags?: string[] }>("/api/tags/search", { signal }), attempt);
  const directory = usePresentationQuery(scope, JSON.stringify(["genre-directory", revision]), manage,
    signal => personalAPI<string[]>("/api/tags", { signal }), attempt);
  const [lastDirectory, setLastDirectory] = useState<string[]>();
  const loading = manage ? directory.loading : result.loading;
  const queryError = manage ? directory.error : result.error;
  const error = queryError === undefined || queryError === dismissed ? "" : queryError instanceof Error ? queryError.message : "Couldn’t load genres.";

  const mergedMap = new Map<string, string>();
  const addTag = (raw: string) => {
    const tag = raw.trim();
    const key = genreKey(tag);
    if (!tag || key.startsWith("genre:") || mergedMap.has(key)) return;
    mergedMap.set(key, tag);
  };

  if (!manage) {
    const canonical = result.data?.catalogueTags ?? [];
    const suggestions = [...(result.data?.tags ?? []), ...selected, ...suggestedTags, ...snapshot.catalogue.flatMap(work => work.tags)];
    canonical.forEach(addTag);
    reconcileGenreSuggestions(scope, suggestions).forEach(addTag);
  }

  // Edit only global, persisted genres. Search results also include private
  // suggestions and unsaved values, which are not directory entries.
  const allTags = (manage ? editableGenres(directory.data ?? lastDirectory ?? []) : Array.from(mergedMap.values()))
    .sort((left, right) => formatTagLabel(left).localeCompare(formatTagLabel(right), undefined, { sensitivity: "base" }));
  const selectedKeys = new Set(selected.map(genreKey));
  const normalizedFilter = genreKey(filter);
  const visibleTags = allTags.filter(tag => !normalizedFilter || rename?.tag === tag
    || genreKey(tag).includes(normalizedFilter) || genreKey(formatTagLabel(tag)).includes(normalizedFilter));
  const hasExactMatch = allTags.some(tag => genreKey(tag) === normalizedFilter || genreKey(formatTagLabel(tag)) === normalizedFilter);

  function addCustomTag() {
    const custom = filter.trim();
    if (!custom) return;
    if (!selectedKeys.has(genreKey(custom))) {
      onToggle(custom);
    }
    setFilter("");
  }

  async function changeDirectory(oldName: string, newName: string | null) {
    if (!manage || pending.current) return;
    if (newName === oldName) return;
    if (newName === "") { setMutationError("Enter a genre name."); return; }
    const witness = workVersion?.();
    const release = acquireMutationResources(scope, [
      sharedQueryResource("genre-picker-directory"), ...(witness ? [workBibliography(witness.id)] : []),
    ]);
    if (!release) { setMutationError("Another change is in progress."); return; }
    pending.current = true; setSaving(true); setMutationError("");
    try {
      const query = witness ? "?" + new URLSearchParams({ workId: witness.id, workVersion: witness.version }) : "";
      const result = await personalAPI<GenreEdit & { success: boolean }>("/api/tags/" + encodeURIComponent(oldName) + query,
        { method: newName === null ? "DELETE" : "PUT", body: newName === null ? undefined : JSON.stringify({ newName }), signal: scope.signal });
      if (!result?.success || result.oldName !== oldName || result.newName !== newName) throw new Error("Couldn’t confirm the genre change.");
      if (!isCurrentAccountScope(scope)) return;
      recordGenreEdit(scope, result);
      setLastDirectory(allTags.flatMap(tag => tag === result.oldName ? result.newName === null ? [] : [result.newName] : [tag]));
      invalidateQueries(scope, "workMetadata");
    } catch (cause) {
      if (isCurrentAccountScope(scope)) setMutationError(cause instanceof Error ? cause.message : "Couldn’t change the genre.");
    } finally {
      pending.current = false; setSaving(false); release();
    }
  }

  function finishRename(value: string, tag: string) {
    setRename(undefined);
    if (!cancelRename.current) void changeDirectory(tag, value.trim());
  }

  function changeMode() {
    if (!canEdit || pending.current) return;
    setMutationError("");
    setRename(undefined);
    setEditing(!editing);
  }

  return (
    <PanelSurface>
      <PanelHeader
        leading={<PanelNavButton direction="back" aria-label="Back to Work Info" title="Back"
          disabled={saving} onClick={() => { if (!pending.current) onBack(); }} />}
        title="Genres"
        trailing={canEdit ? <PanelButton variant="icon" icon={manage ? "check" : "pencil-square"}
          title={manage ? "Done" : "Edit"} aria-label={manage ? "Finish editing genres" : "Edit genres"}
          aria-pressed={manage} disabled={saving} onClick={changeMode} /> : undefined}
      />
      {(mutationError || error) && <PanelIssue key={mutationError || error} message={mutationError || error}
        onDismiss={() => { setMutationError(""); setDismissed(() => queryError); }}
        action={error && !mutationError ? <PanelButton variant="text" onClick={() => setAttempt(value => value + 1)}>Retry</PanelButton> : undefined} />}
      <SearchablePickerBody filter={filter} onFilterChange={setFilter} searchLabel="Find in genres"
        state={loading && !allTags.length ? "loading" : !visibleTags.length && (manage || !filter.trim()) ? "empty" : "ready"}
        pending={<PanelTableSkeleton label="Loading genres" />} emptyMessage={filter.trim() ? "No matching genres." : "No genres yet."}
        onCreate={manage || hasExactMatch ? undefined : addCustomTag}>
        {visibleTags.map(tag => manage ? <PanelTableCell key={tag} layout="inline"
          icon={<ConfirmAction title={`Remove “${formatTagLabel(tag)}”?`} message="This removes the genre from every work that uses it."
            acceptLabel="Remove genre" tone="danger" onAccept={() => void changeDirectory(tag, null)}
            trigger={props => <PanelButton {...props} variant="icon" size="sm" icon="minus-circle" tone="danger" iconSize={18}
              aria-label={`Remove ${formatTagLabel(tag)}`} disabled={saving} />} />}
          title={rename?.tag === tag
            ? <input className="genre-picker__name" aria-label={`Rename ${formatTagLabel(tag)}`} value={rename.value} ref={focusGenreInput} maxLength={120}
              onChange={event => setRename({ tag, value: event.currentTarget.value })}
              onBlur={event => finishRename(event.currentTarget.value, tag)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter" || event.key === "Escape") {
                  event.preventDefault();
                  cancelRename.current = event.key === "Escape";
                  event.currentTarget.blur();
                }
              }} />
            : <button type="button" className="genre-picker__name" disabled={saving} onClick={() => {
              cancelRename.current = false;
              setRename({ tag, value: formatTagLabel(tag) });
            }}>{formatTagLabel(tag)}</button>} />
          : <PickerRow key={tag} layout="inline" title={formatTagLabel(tag)}
            selected={selectedKeys.has(genreKey(tag))} onClick={() => onToggle(tag)} />)}
      </SearchablePickerBody>
    </PanelSurface>
  );
}
