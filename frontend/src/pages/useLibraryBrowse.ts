import type { AccountScope } from "../application/accountScope";
import { useSharedQuery } from "../hooks/useSharedQuery";
import { catalogueBrowseQuery, showcaseQuery, type BrowseSection } from "../services/libraryBrowse";

export function useLibraryBrowse(section: BrowseSection | null, scope: AccountScope, active = true) {
  const owner = section === "showcase" ? showcaseQuery(scope) : section === "catalogue" ? catalogueBrowseQuery(scope) : undefined;
  const snapshot = useSharedQuery(owner, active, false);
  const error = snapshot.error instanceof Error ? snapshot.error.message : snapshot.error ? "Could not load books." : snapshot.data?.error;
  return {
    works: snapshot.data?.works ?? [],
    error: snapshot.loading ? undefined : error,
    pending: !!section && (snapshot.loading || (!snapshot.data && !error)),
    refresh: () => { void owner?.refresh(); },
  };
}
