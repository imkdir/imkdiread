import { useEffect, useState } from "react";
import { personalAPI } from "../../services/personalCatalogue";
import {
  PanelTableSkeleton,
  PanelBody,
  PanelGroupedTable,
  PanelHeader,
  PanelIssue,
  PanelNavButton,
  PanelSelectionMark,
  PanelSurface,
  PanelTableCell,
} from "../../ui/panel";
import { formatTagLabel } from "../../utils/tags";
import { usePersonalLibrary } from "../PersonalLibraryContext";
import "../AuthorsDashboard.css";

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
  const [serverTags, setServerTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      setLoading(true);
      try {
        const data = await personalAPI<{ tags: string[] }>("/api/tags/search", { signal: controller.signal });
        if (!controller.signal.aborted) {
          setServerTags(data.tags ?? []);
          setError("");
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Couldn’t load tags.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, []);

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
    <PanelSurface className="authors-dashboard">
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
      {error && <PanelIssue key={error} message={error} onDismiss={() => setError("")} />}
      <PanelBody gap="md">
        <input
          type="search"
          className="reader-panel-search"
          aria-label="Find in genres"
          placeholder="Find in genres…"
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />

        {loading && !allTags.length ? (
          <PanelTableSkeleton label="Loading genres" />
        ) : !visibleTags.length && !filter.trim() ? (
          <p className="authors-dashboard__status plato-page-empty" role="status">No genres yet.</p>
        ) : (
          <PanelGroupedTable>
            {visibleTags.map((tag) => {
              const isSelected = selectedKeys.has(tag.trim().toLowerCase());
              return (
                <PanelTableCell
                  key={tag}
                  layout="inline"
                  title={formatTagLabel(tag)}
                  aria-pressed={isSelected}
                  actions={isSelected ? <PanelSelectionMark /> : undefined}
                  onClick={() => onToggle(tag)}
                />
              );
            })}
            {filter.trim() && !hasExactMatch && (
              <PanelTableCell
                layout="inline"
                icon="plus"
                title={`Add “${filter.trim()}”`}
                onClick={addCustomTag}
              />
            )}
          </PanelGroupedTable>
        )}
      </PanelBody>
    </PanelSurface>
  );
}
