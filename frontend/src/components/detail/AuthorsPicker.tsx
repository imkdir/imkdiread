import { useAuth } from "../AuthContext";
import { useSharedQuery } from "../../hooks/useSharedQuery";
import { isCurrentAccountScope } from "../../application/accountScope";
import { useState } from "react";
import {
  authorRecordToToken,
  resolveAuthors,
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
  localOnly = false,
  onToggle,
  onBack,
}: {
  selected: AuthorToken[];
  role?: "authors" | "translators" | "editors";
  backLabel?: string;
  localOnly?: boolean;
  onToggle: (token: AuthorToken) => void;
  onBack: () => void;
}) {
  const { scope } = useAuth();
  const owner = authorPickerQuery(scope);
  const list = useSharedQuery(owner);
  const authors = list.data ?? [];
  const loading = list.loading || (list.data === undefined && list.error === undefined);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");

  const loadError = list.error === undefined ? "" : list.error instanceof Error ? list.error.message : "Couldn’t load authors.";

  const selectedIds = new Set(selected.map((entry) => entry.id).filter((id): id is number => typeof id === "number"));
  const selectedNames = new Set(selected.map((entry) => entry.name.trim().toLowerCase()));
  const normalizedFilter = filter.trim().toLowerCase();
  const visibleAuthors = normalizedFilter
    ? authors.filter(
        (author) =>
          author.name.toLowerCase().includes(normalizedFilter) ||
          (author.bio ?? "").toLowerCase().includes(normalizedFilter),
      )
    : authors;
  const hasExactMatch = normalizedFilter
    ? authors.some((author) => author.name.trim().toLowerCase() === normalizedFilter)
    : false;

  async function addNewAuthor() {
    const name = filter.trim();
    if (!name || adding) return;
    if (localOnly) {
      if (!selectedNames.has(name.toLowerCase())) onToggle({ name });
      setFilter("");
      return;
    }
    setAdding(true);
    setError("");
    try {
      const resolved = await resolveAuthors({ authors: [{ name }] });
      if (!isCurrentAccountScope(scope)) return;
      const created = resolved[0];
      if (created) {
        owner.update((current) => {
          if (!current) return current;
          if (current.some((entry) => entry.id === created.id)) return current;
          return [...current, created].sort((a, b) => a.name.localeCompare(b.name));
        });
        if (!selectedIds.has(created.id) && !selectedNames.has(created.name.trim().toLowerCase())) {
          onToggle(authorRecordToToken(created));
        }
      } else if (!selectedNames.has(name.toLowerCase())) {
        onToggle({ name });
      }
      setFilter("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t add author.");
    } finally {
      setAdding(false);
    }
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
      {(error || loadError) && <PanelIssue key={error || loadError} message={error || loadError} dismissible={Boolean(error)} onDismiss={error ? () => setError("") : undefined} action={!error ? <button type="button" onClick={() => void owner.refresh()}>Retry</button> : undefined} />}
      <PanelBody gap="md">
        <input
          type="search"
          className="reader-panel-search"
          aria-label={`Find in ${role}`}
          placeholder={`Find in ${role}…`}
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />

        {loading && !authors.length ? (
          <PanelTableSkeleton label="Loading authors" avatarClassName="authors-dashboard__row-avatar" rowClassName="authors-dashboard__row" />
        ) : !visibleAuthors.length && !filter.trim() ? (
          <p className="authors-dashboard__status plato-page-empty" role="status">No authors yet.</p>
        ) : (
          <PanelGroupedTable>
            {visibleAuthors.map((author) => {
              const isSelected =
                selectedIds.has(author.id) || selectedNames.has(author.name.trim().toLowerCase());
              return (
                <PanelTableCell
                  key={author.id}
                  layout="inline"
                  className="authors-dashboard__row"
                  title={author.name}
                  aria-pressed={isSelected}
                  actions={isSelected ? <PanelSelectionMark /> : undefined}
                  icon={
                    author.avatar_img_url ? (
                      <img
                        src={resolveApiUrl(author.avatar_img_url)}
                        alt=""
                        className="authors-dashboard__row-avatar"
                      />
                    ) : (
                      <span className="authors-dashboard__row-avatar authors-dashboard__row-avatar--empty" aria-hidden="true">
                        <AppIcon name="users" size={14} />
                      </span>
                    )
                  }
                  onClick={() => onToggle(authorRecordToToken(author))}
                />
              );
            })}
            {filter.trim() && !hasExactMatch && (
              <PanelTableCell
                layout="inline"
                icon="plus"
                title={adding ? `Adding “${filter.trim()}”…` : `Add “${filter.trim()}”`}
                disabled={adding}
                onClick={() => void addNewAuthor()}
              />
            )}
          </PanelGroupedTable>
        )}
      </PanelBody>
    </PanelSurface>
  );
}
