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
  PanelBody,
  PanelGroupedTable,
  PanelHeader,
  PanelIssue,
  PanelNavButton,
  PanelSelectionMark,
  PanelSurface,
  PanelTableCell,
} from "../../ui/panel";
import { resolveApiUrl } from "../../utils/APIClient";
import { AppIcon } from "../AppIcon";
import "../AuthorsDashboard.css";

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
    <PanelSurface className="authors-dashboard">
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
      <PanelBody gap="md">
        <input
          type="search"
          className="reader-panel-search"
          aria-label={`Find in ${role}`}
          placeholder={`Find in ${role}…`}
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />

        {loading && !candidates.length ? (
          <PanelTableSkeleton label="Loading authors" avatarClassName="authors-dashboard__row-avatar" rowClassName="authors-dashboard__row" />
        ) : !visibleAuthors.length && !filter.trim() ? (
          <p className="authors-dashboard__status plato-page-empty" role="status">No authors yet.</p>
        ) : (
          <PanelGroupedTable>
            {visibleAuthors.map((author) => {
              const isSelected =
                (author.id !== undefined && selectedIds.has(author.id)) || selectedNames.has(author.name.trim().toLowerCase());
              return (
                <PanelTableCell
                  key={author.id ?? `draft:${author.name.toLowerCase()}`}
                  layout="inline"
                  className="authors-dashboard__row"
                  title={author.name}
                  aria-pressed={isSelected}
                  actions={isSelected ? <PanelSelectionMark /> : undefined}
                  icon={
                    author.avatarUrl ? (
                      <img
                        src={resolveApiUrl(author.avatarUrl)}
                        alt=""
                        className="authors-dashboard__row-avatar"
                      />
                    ) : (
                      <span className="authors-dashboard__row-avatar authors-dashboard__row-avatar--empty" aria-hidden="true">
                        <AppIcon name="users" size={14} />
                      </span>
                    )
                  }
                  onClick={() => onToggle(author)}
                />
              );
            })}
            {filter.trim() && !hasExactMatch && (
              <PanelTableCell
                layout="inline"
                icon="plus"
                title={`Add “${filter.trim()}”`}
                onClick={addNewAuthor}
              />
            )}
          </PanelGroupedTable>
        )}
      </PanelBody>
    </PanelSurface>
  );
}
