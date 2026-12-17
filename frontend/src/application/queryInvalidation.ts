import { isCurrentAccountScope, type AccountScope } from "./accountScope";

// A committed domain change declares its dependent read projections. Keep
// presentation events (navigation, animation, focus) outside this contract.
const dependencies = {
  workMetadata: ["personalCatalogue", "workSearch", "quoteSearch", "catalogueBrowse", "showcase", "adminCatalogue", "readerWork", "savedVocabulary", "workConversations"],
  workBibliography: ["personalCatalogue", "workSearch", "catalogueBrowse", "showcase", "authorArtwork", "adminAuthors", "adminCatalogue", "authorPicker", "readerContributors", "savedVocabulary"],
  authors: ["personalCatalogue", "workSearch", "catalogueBrowse", "showcase", "authorArtwork", "readerContributors", "adminAuthors", "adminCatalogue", "authorPicker"],
  workActivity: ["personalCatalogue", "workSearch", "catalogueBrowse", "showcase"],
  workArtwork: ["readerWork"],
  // Reader routes may alias the same logical Work. Until writes carry a
  // canonical dependency identity, invalidate active knowledge projections
  // within the account rather than guessing from a presentation route ID.
  conversationContent: ["workConversations"],
  quoteContent: ["readerQuotes", "quotePreviews", "quoteSearch"],
  highlightContent: ["readerHighlights"],
  vocabularyContent: ["savedVocabulary"],
  bookLeafActivity: ["profileSummary", "profileActivities"],
  readingProgress: ["personalCatalogue", "workSearch", "catalogueBrowse", "showcase", "profileSummary"],
} as const;
export type QueryChange = keyof typeof dependencies;
export type QueryResource = (typeof dependencies)[QueryChange][number];

type RevisionView = { getSnapshot: () => number; subscribe: (listener: () => void) => () => void };
type Revision = RevisionView & { advance: () => void };
const sessions = new WeakMap<AccountScope, Map<QueryResource, Revision>>();

function ownedRevision(scope: AccountScope, resource: QueryResource): Revision {
  let resources = sessions.get(scope);
  if (!resources) {
    resources = new Map();
    sessions.set(scope, resources);
  }
  let revision = resources.get(resource);
  if (!revision) {
    let version = 0;
    const listeners = new Set<() => void>();
    scope.signal.addEventListener("abort", () => listeners.clear(), { once: true });
    revision = {
      getSnapshot: () => version,
      subscribe: listener => {
        if (!isCurrentAccountScope(scope)) return () => {};
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      advance: () => {
        ++version;
        const failures: unknown[] = [];
        for (const listener of [...listeners]) {
          if (scope.signal.aborted) break;
          try { listener(); } catch (error) { failures.push(error); }
        }
        if (failures.length) throw new AggregateError(failures, "Query projection invalidation failed.");
      },
    };
    resources.set(resource, revision);
  }
  return revision;
}

export function queryRevision(scope: AccountScope, resource: QueryResource): RevisionView {
  return ownedRevision(scope, resource);
}

// A mutation may affect several projections, but each projection receives at
// most one invalidation for this publication. A retired session cannot publish.
export function invalidateQueries(scope: AccountScope, ...changes: QueryChange[]) {
  if (!isCurrentAccountScope(scope)) return;
  const resources = new Set<QueryResource>(changes.flatMap(change => [...dependencies[change]]));
  const failures: unknown[] = [];
  for (const resource of resources) {
    if (!isCurrentAccountScope(scope)) break;
    try { ownedRevision(scope, resource).advance(); } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures, "Query invalidation failed.");
}
