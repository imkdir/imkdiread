import { useAuth } from "../AuthContext";
import { usePresentationQuery } from "../../hooks/usePresentationQuery";
import { queryRevision } from "../../application/queryInvalidation";
import { useState, useSyncExternalStore } from "react";
import { personalAPI } from "../../services/personalCatalogue";
import {
  PanelButton,
  PanelTableSkeleton,
  PanelHeader,
  PanelIssue,
  PanelNavButton,
  PanelSurface,
} from "../../ui/panel";
import { formatTagLabel } from "../../utils/tags";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import { PickerRow, SearchablePickerBody } from "../../ui/picker";

export function TagsPicker({
  selected,
  suggestedTags = [],
  onToggle,
  onBack,
}: {
  selected: string[];
  suggestedTags?: string[];
  onToggle: (tag: string) => void;
  onBack: () => void;
}) {
  const { snapshot } = usePersonalLibrary();
  const { scope } = useAuth();
  const dependency = queryRevision(scope, "personalCatalogue");
  const revision = useSyncExternalStore(dependency.subscribe, dependency.getSnapshot);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState("");
  const [dismissed, setDismissed] = useState<unknown>();
  const result = usePresentationQuery(scope, JSON.stringify(["genre-picker", revision]), true,
    signal => personalAPI<{ tags: string[] }>("/api/tags/search", { signal }), attempt);
  const serverTags = result.data?.tags ?? [];
  const loading = result.loading;
  const error = result.error === undefined || result.error === dismissed ? "" : result.error instanceof Error ? result.error.message : "Couldn’t load tags.";

  const mergedMap = new Map<string, string>();
  const addTag = (raw: string) => {
    const tag = raw.trim();
    if (!tag || tag.startsWith("genre:")) return;
    const key = tag.toLowerCase();
    if (!mergedMap.has(key)) mergedMap.set(key, tag);
  };

  for (const tag of selected) addTag(tag);
  for (const tag of suggestedTags) addTag(tag);
  for (const work of snapshot.catalogue) {
    for (const tag of work.tags) addTag(tag);
  }
  for (const tag of serverTags) addTag(tag);

  const allTags = Array.from(mergedMap.values()).sort((left, right) =>
    formatTagLabel(left).localeCompare(formatTagLabel(right), undefined, { sensitivity: "base" }),
  );
  const selectedKeys = new Set(selected.map((tag) => tag.trim().toLowerCase()));
  const normalizedFilter = filter.trim().toLowerCase();
  const visibleTags = normalizedFilter
    ? allTags.filter(
        (tag) =>
          tag.toLowerCase().includes(normalizedFilter) ||
          formatTagLabel(tag).toLowerCase().includes(normalizedFilter),
      )
    : allTags;
  const hasExactMatch = normalizedFilter
    ? allTags.some(
        (tag) =>
          tag.trim().toLowerCase() === normalizedFilter ||
          formatTagLabel(tag).trim().toLowerCase() === normalizedFilter,
      )
    : false;

  function addCustomTag() {
    const custom = filter.trim();
    if (!custom) return;
    if (!selectedKeys.has(custom.toLowerCase())) {
      onToggle(custom);
    }
    setFilter("");
  }

  return (
    <PanelSurface>
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label="Back to Work Info"
            title="Back"
            onClick={onBack}
          />
        }
        title="Genres"
      />
      {error && <PanelIssue key={error} message={error} onDismiss={() => setDismissed(() => result.error)} action={<PanelButton variant="text" onClick={() => setAttempt(value => value + 1)}>Retry</PanelButton>} />}
      <SearchablePickerBody filter={filter} onFilterChange={setFilter} searchLabel="Find in genres"
        state={loading && !allTags.length ? "loading" : !visibleTags.length && !filter.trim() ? "empty" : "ready"}
        pending={<PanelTableSkeleton label="Loading genres" />} emptyMessage="No genres yet."
        onCreate={hasExactMatch ? undefined : addCustomTag}>
        {visibleTags.map(tag => <PickerRow key={tag} layout="inline" title={formatTagLabel(tag)}
          selected={selectedKeys.has(tag.trim().toLowerCase())} onClick={() => onToggle(tag)} />)}
      </SearchablePickerBody>
    </PanelSurface>
  );
}
