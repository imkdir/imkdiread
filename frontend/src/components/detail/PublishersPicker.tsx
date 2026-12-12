import { useState } from "react";
import { usePresentationQuery } from "../../hooks/usePresentationQuery";
import { personalAPI } from "../../services/personalCatalogue";
import { PanelButton, PanelHeader, PanelIssue, PanelNavButton, PanelSurface, PanelTableSkeleton } from "../../ui/panel";
import { PickerRow, SearchablePickerBody } from "../../ui/picker";
import { useAuth } from "../AuthContext";

const publisherKey = (name: string) => name.normalize("NFKC").toLowerCase();

export function PublishersPicker({ selected, onSelect, onBack }: {
  selected?: string;
  onSelect: (publisher: string) => void;
  onBack: () => void;
}) {
  const { scope } = useAuth();
  const [filter, setFilter] = useState("");
  const [attempt, setAttempt] = useState(0);
  const result = usePresentationQuery(scope, "publishers-picker", true,
    signal => personalAPI<{ publishers: string[] }>("/api/publishers", { signal }), attempt);
  const query = filter.trim();
  const directory = result.data?.publishers ?? [];
  const selectedKey = publisherKey(selected ?? "");
  const names = selected && !directory.some(name => publisherKey(name) === selectedKey) ? [selected, ...directory] : directory;
  const matches = names.filter(name => publisherKey(name).includes(publisherKey(query)));
  const canCreate = Boolean(result.data && query && !matches.length && query.length <= 160);

  return <PanelSurface>
    <PanelHeader title="Publishers" leading={<PanelNavButton direction="back" aria-label="Back to File Info" onClick={onBack} />} />
    {result.error !== undefined && <PanelIssue message={result.error instanceof Error ? result.error.message : "Couldn’t load publishers."}
      dismissible={false} action={<PanelButton variant="text" onClick={() => setAttempt(value => value + 1)}>Retry</PanelButton>} />}
    <SearchablePickerBody filter={filter} onFilterChange={value => setFilter(value.slice(0, 160))} searchLabel="Find in publishers"
      state={result.loading ? "loading" : matches.length || canCreate || result.error !== undefined ? "ready" : "empty"}
      pending={<PanelTableSkeleton label="Loading publishers" />} emptyMessage="No publishers yet."
      createLabel={name => `Add publisher ${name}`} onCreate={canCreate ? () => onSelect(query) : undefined}>
      {matches.map(name => <PickerRow key={name} layout="inline" title={name} selected={publisherKey(name) === selectedKey} onClick={() => onSelect(name)} />)}
    </SearchablePickerBody>
  </PanelSurface>;
}
