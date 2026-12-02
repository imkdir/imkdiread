import { useEffect, useState } from "react";
import { personalAPI } from "../services/personalCatalogue";
import { profilePath, type RelationshipStats } from "../services/profile";
import type { User } from "../types";
import {
  PanelBody,
  PanelButton,
  PanelGroupedTable,
  PanelHeader,
  PanelNavButton,
  PanelPlaceholderCell,
  PanelSurface,
  PanelTableCell,
} from "../ui/panel";

const labels = { following: "Following", followers: "Followers" };
export type ProfileRelationship = keyof typeof labels;

export function ProfileRelationshipRows({ counts, onOpen }: {
  counts?: RelationshipStats;
  onOpen: (kind: ProfileRelationship) => void;
}) {
  return (["following", "followers"] as const).map((kind) => (
    <PanelTableCell key={kind} title={labels[kind]} icon="users" subtitle={counts?.[kind]}
      onClick={() => onOpen(kind)} />
  ));
}

export function ProfileRelationshipList({ username, kind, allowLookup, onBack, onOpen }: {
  username: string;
  kind: ProfileRelationship;
  allowLookup?: boolean;
  onBack: () => void;
  onOpen: (username: string) => void;
}) {
  const [people, setPeople] = useState<Pick<User, "id" | "username">[]>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void personalAPI<{ users: Pick<User, "id" | "username">[] }>(
      profilePath(username) + "/relationships/" + kind, { signal: controller.signal },
    ).then(({ users }) => {
      if (!controller.signal.aborted) setPeople(users);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t load this list.");
    });
    return () => controller.abort();
  }, [username, kind]);

  return (
    <PanelSurface>
      <PanelHeader title={labels[kind]} leading={
        <PanelNavButton aria-label="Back to Profile" title="Back to Profile" onClick={onBack} />
      } />
      <PanelBody gap="sm">
        {allowLookup && (
          <form className="profile-drawer__lookup" onSubmit={(event) => {
            event.preventDefault();
            if (query.trim()) onOpen(query.trim());
          }}>
            <input className="reader-panel-search" type="search" aria-label="Find by username" placeholder="Find by username"
              value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
            <PanelButton type="submit" variant="borderless" disabled={!query.trim()}>Open</PanelButton>
          </form>
        )}
        <PanelGroupedTable className="profile-drawer__list">
          {error ? <PanelPlaceholderCell role="alert" tone="danger">{error}</PanelPlaceholderCell>
            : !people ? <PanelPlaceholderCell role="status">Loading…</PanelPlaceholderCell>
              : !people.length ? <PanelPlaceholderCell>{kind === "followers" ? "No followers yet." : "Following no one yet."}</PanelPlaceholderCell>
                : people.map(({ id, username }) => (
                  <PanelTableCell key={id} title={username} icon="users" onClick={() => onOpen(username)} />
                ))}
        </PanelGroupedTable>
      </PanelBody>
    </PanelSurface>
  );
}
