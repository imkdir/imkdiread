import { useAuth } from "../AuthContext";
import { useSharedQuery } from "../../hooks/useSharedQuery";
import { useState } from "react";
import {
  authorRecordToToken,
  authorPickerQuery,
  type AuthorToken,
} from "../../services/authorsService";
import {
  PanelTableSkeleton,
  PanelHeader,
  PanelIssue,
  PanelNavButton,
  PanelSurface,
} from "../../ui/panel";
import { PickerRow, SearchablePickerBody } from "../../ui/picker";
import { AuthorRowAvatar, authorRowAvatarClass } from "../AuthorRowAvatar";

export function AuthorsPicker({
  selected,
  role = "authors",
  backLabel = "Back to Work Info",
  onToggle,
  onBack,
}: {
  selected: AuthorToken[];
  role?: "authors" | "translators" | "editors";
  backLabel?: string;
  onToggle: (token: AuthorToken) => void;
  onBack: () => void;
}) {
  const { scope } = useAuth();
  const owner = authorPickerQuery(scope);
  const list = useSharedQuery(owner);
  const authors = list.data ?? [];
  const loading = list.loading || (list.data === undefined && list.error === undefined);
  const [filter, setFilter] = useState("");

  const loadError = list.error === undefined ? "" : list.error instanceof Error ? list.error.message : "Couldn’t load authors.";

  const selectedIds = new Set(selected.map((entry) => entry.id).filter((id): id is number => typeof id === "number"));
  const selectedNames = new Set(selected.map((entry) => entry.name.trim().toLowerCase()));
  const normalizedFilter = filter.trim().toLowerCase();
  const inventory = authors.map(authorRecordToToken);
  // Unsaved contributors still belong to this picker, but not to the account inventory.
  const draftOnly = selected.filter(token => !inventory.some(author =>
    (token.id !== undefined && token.id === author.id) || token.name.trim().toLowerCase() === author.name.trim().toLowerCase()));
  const candidates = [...inventory, ...draftOnly];
  const visibleAuthors = normalizedFilter ? candidates.filter(author =>
    author.name.toLowerCase().includes(normalizedFilter) || (author.bio ?? "").toLowerCase().includes(normalizedFilter)) : candidates;
  const hasExactMatch = Boolean(normalizedFilter && candidates.some(author => author.name.trim().toLowerCase() === normalizedFilter));

  function addNewAuthor() {
    const name = filter.trim();
    if (!name || selectedNames.has(name.toLowerCase())) return;
    onToggle({ name });
    setFilter("");
  }

  return (
    <PanelSurface>
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label={backLabel}
            title="Back"
            onClick={onBack}
          />
        }
        title={role[0].toUpperCase() + role.slice(1)}
      />
      {loadError && <PanelIssue key={loadError} message={loadError} dismissible={false} action={<button type="button" onClick={() => void owner.refresh()}>Retry</button>} />}
      <SearchablePickerBody filter={filter} onFilterChange={setFilter} searchLabel={`Find in ${role}`}
        state={loading && !candidates.length ? "loading" : !visibleAuthors.length && !filter.trim() ? "empty" : "ready"}
        pending={<PanelTableSkeleton label="Loading authors" avatarClassName={authorRowAvatarClass} rowClassName="authors-dashboard__row" />}
        emptyMessage="No authors yet." onCreate={hasExactMatch ? undefined : addNewAuthor}>
        {visibleAuthors.map((author) => {
          const isSelected = (author.id !== undefined && selectedIds.has(author.id)) || selectedNames.has(author.name.trim().toLowerCase());
          return <PickerRow key={author.id ?? `draft:${author.name.toLowerCase()}`} layout="inline"
            className="authors-dashboard__row" title={author.name} selected={isSelected}
            icon={<AuthorRowAvatar source={author.avatarUrl} />} onClick={() => onToggle(author)} />;
        })}
      </SearchablePickerBody>
    </PanelSurface>
  );
}
