import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { Work } from "../types";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { useLibraryBrowse } from "./useLibraryBrowse";
import { SearchResults } from "./SearchResults";
import { FloatingDrawer } from "../components/FloatingDrawer";
import { AppIcon, type AppIconName } from "../components/AppIcon";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { catalogueSearchWork, needsCatalogueReview } from "../services/personalCatalogue";
import { useAuth } from "../components/AuthContext";
import { readGuestActivity } from "../services/guestActivity";
import { ReaderSlidePanel } from "../components/ReaderEdgeBookmarks";

import "./SearchPage.css";

interface SearchFieldProps {
  query: string;
  onQueryChange: (query: string) => void;
}

const filters = [
  { id: "all", label: "All", icon: "search" },
  { id: "read", label: "Finished", icon: "check-circle-filled" },
  { id: "liked", label: "Liked", icon: "heart-filled" },
  { id: "shelved", label: "Shelved", icon: "clock-filled" },
] as const satisfies ReadonlyArray<{ id: string; label: string; icon: AppIconName }>;

interface SearchResultState {
  key: string;
  works: Work[];
  error?: string;
}

function LibrarySearch({
  query,
  onQueryChange,
  inBookmark = false,
  active = true,
  onResultOpen,
}: SearchFieldProps & {
  inBookmark?: boolean;
  active?: boolean;
  onResultOpen?: () => void;
}) {
  const { user } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const userId = user?.id;
  const [filterIndex, setFilterIndex] = useState(0);
  const [catalogueFromQuery, setCatalogueFromQuery] = useState<string | null>(null);
  const [catalogueView, setCatalogueView] = useState<"list" | "cover">("list");
  const isCatalogue = catalogueFromQuery === query;
  if (catalogueFromQuery !== null && !isCatalogue) setCatalogueFromQuery(null);
  const [results, setResults] = useState<SearchResultState>();
  const filter = filters[filterIndex];
  const nextFilterIndex = (filterIndex + 1) % filters.length;
  const previousFilterIndex = (filterIndex + filters.length - 1) % filters.length;
  const nextFilter = filters[nextFilterIndex];
  const shelf = filter.id;
  const term = query.trim();
  const hasSearch = !isCatalogue && (Boolean(term) || shelf !== "all");
  const searchKey = JSON.stringify([userId, shelf, term]);
  const currentResults = results?.key === searchKey ? results : undefined;
  const personalWorks = shelf === "all" ? snapshot.catalogue.filter((work) => !needsCatalogueReview(work)
    && (isCatalogue ? "" : term).toLocaleLowerCase().split(/\s+/).every((word) =>
      [work.title, ...work.authors, ...work.tags, work.description].join(" ").toLocaleLowerCase().includes(word)))
    .map(catalogueSearchWork) : [];
  const noMatches = hasSearch && currentResults && !currentResults.error && currentResults.works.length === 0 && !personalWorks.length;
  const showSuggestions = !isCatalogue && shelf === "all" && (!term || noMatches);
  const browseSection = isCatalogue ? "catalogue" : showSuggestions ? "showcase" : null;
  const browse = useLibraryBrowse(active ? browseSection : null, userId);

  const backToSearch = () => setCatalogueFromQuery(null);

  function search(nextQuery: string) {
    if (isCatalogue) {
      backToSearch();
      setFilterIndex(0);
    }
    onQueryChange(nextQuery);
  }

  useEffect(() => {
    if (!active || !hasSearch) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: term });
        let response;
        if (shelf !== "all" && !userId) {
          const workIds = readGuestActivity().filter((work) => work[shelf]).map(({ workId }) => workId);
          if (!workIds.length) {
            setResults({ key: searchKey, works: [] });
            return;
          }
          response = await request("/api/search", {
            method: "POST",
            body: JSON.stringify({ q: term, workIds }),
            signal: controller.signal,
          });
        } else {
          if (shelf !== "all") params.set("shelf", shelf);
          response = await request("/api/search?" + params, { signal: controller.signal });
        }
        const data = await readJsonSafe<{ error?: string; results?: Work[] }>(response);
        if (!response.ok) throw new Error(getApiErrorMessage(data, "Search failed."));
        if (!controller.signal.aborted) setResults({ key: searchKey, works: data?.results ?? [] });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResults({
            key: searchKey,
            works: [],
            error: error instanceof Error && error.message ? error.message : "Search failed.",
          });
        }
      }
    }, term ? 300 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, hasSearch, searchKey, shelf, term, userId]);

  return (
    <div className="search-page">
      <div className="search-page__field">
        <button
          className="search-page__filter"
          type="button"
          data-filter={isCatalogue ? "catalogue" : shelf}
          aria-label={isCatalogue ? "Back to Search" : `Library filter: ${filter.label}. Next: ${nextFilter.label}`}
          title={isCatalogue ? "Back to Search" : `Showing ${filter.label.toLowerCase()} books`}
          onClick={isCatalogue ? backToSearch : () => setFilterIndex(nextFilterIndex)}
        >
          {isCatalogue ? (
            <>
              <AppIcon className="search-page__filter-glyph" data-glyph="catalogue" name="books-vertical" size={26} />
              <AppIcon className="search-page__filter-glyph" data-glyph="back" name="chevron-backward" size={26} />
            </>
          ) : filters.map(({ id, icon }, index) => (
            <AppIcon
              key={id}
              className="search-page__filter-glyph"
              data-shelf={id}
              data-glyph={index === filterIndex ? "current" : index === previousFilterIndex ? "previous" : undefined}
              name={icon}
              size={id === "all" ? 19 : 26}
            />
          ))}
        </button>
        <input
          id={inBookmark ? "reader-search-input" : "global-search-input"}
          className="reader-panel-search"
          type="search"
          aria-label="Find in library"
          placeholder="Find in library…"
          value={isCatalogue ? "" : query}
          onChange={(event) => search(event.target.value)}
          autoFocus={!inBookmark}
        />
      </div>
      <div className="search-page__results" key={isCatalogue ? "catalogue" : "search"}>
        {hasSearch && !currentResults && <p role="status">Searching…</p>}
        {hasSearch && currentResults?.error && <p role="status">{currentResults.error}</p>}
        {noMatches && <p role="status">{shelf === "all" ? "No matching books." : `No matching ${filter.label.toLowerCase()} books.`}</p>}
        {browseSection && active && (
          <>
            {isCatalogue && browse.pending && !browse.works.length && <p role="status">Loading books…</p>}
            {browse.error && <p role="status">{browse.error}</p>}
            {!browse.pending && !browse.error && !browse.works.length && !(isCatalogue && personalWorks.length) && <p role="status">No books to show.</p>}
            {(browse.works.length > 0 || (isCatalogue && personalWorks.length > 0)) && (
              <SearchResults
                key={browse.version}
                works={isCatalogue ? [...personalWorks, ...browse.works] : browse.works}
                label={isCatalogue ? "Catalogue books" : "Suggested books"}
                inBookmark={inBookmark}
                view={isCatalogue ? catalogueView : "cover"}
                onOpen={onResultOpen}
                onSearch={search}
                onShelve={browse.updateShelf}
                stagger={!isCatalogue}
                compact={isCatalogue}
              />
            )}
          </>
        )}
        {hasSearch && (Boolean(currentResults?.works.length) || personalWorks.length > 0) && (
          <SearchResults
            works={[...personalWorks, ...(currentResults?.works ?? [])]}
            label={shelf === "all" ? "Search results" : `${filter.label} books`}
            inBookmark={inBookmark}
            onOpen={onResultOpen}
            onSearch={search}
            onShelve={(workId, shelved) => {
              setResults((previous) => previous?.key === searchKey ? {
                ...previous,
                works: previous.works
                  .map((work) => work.id === workId ? { ...work, shelved } : work)
                  .filter((work) => shelf !== "shelved" || work.shelved),
              } : previous);
            }}
          />
        )}
      </div>
      <footer className="search-page__footer">
        {isCatalogue ? (
          <>
            <button type="button" onClick={backToSearch}>Back to Search</button>
            <div className="search-page__view-switch" role="group" aria-label="Catalogue view">
              <button type="button" aria-label="List" title="List" aria-pressed={catalogueView === "list"} onClick={() => setCatalogueView("list")}>
                <AppIcon name="list" size={16} />
              </button>
              <button type="button" aria-label="Cover" title="Cover" aria-pressed={catalogueView === "cover"} onClick={() => setCatalogueView("cover")}>
                <AppIcon name="book-closed" size={16} />
              </button>
            </div>
          </>
        ) : (
          <>
            <button type="button" onClick={() => setCatalogueFromQuery(query)}>Browse All</button>
            {showSuggestions && (
              <button
                type="button"
                className="search-page__refresh"
                aria-label="Refresh suggestions"
                title="Refresh"
                onClick={browse.refresh}
                disabled={browse.pending}
              >
                <AppIcon name="retry" size={19} />
              </button>
            )}
          </>
        )}
      </footer>
    </div>
  );
}

export function SearchPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const handleClose = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("/");
    }
  };

  return (
    <FloatingDrawer
      isOpen
      title="Search"
      onClose={handleClose}
      defaultPlacement="center"
      defaultViewportRatio={{ width: 0.8, height: 0.8 }}
      minSize={{ width: 640, height: 420 }}
      bodyStyle={{ minHeight: 0, padding: 0 }}
    >
      <LibrarySearch
        query={params.get("q") ?? ""}
        onQueryChange={(query) => setParams((current) => {
          const next = new URLSearchParams(current);
          if (query) next.set("q", query);
          else next.delete("q");
          return next;
        }, { replace: true })}
      />
    </FloatingDrawer>
  );
}

interface SearchDrawerProps extends SearchFieldProps {
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}

export function SearchDrawer({ isOpen, onToggle, onClose, query, onQueryChange }: SearchDrawerProps) {
  return (
    <ReaderSlidePanel kind="search" mode={isOpen ? "open" : "closed"} onToggle={onToggle} onClose={onClose}>
      <div className="reader-panel-surface reader-search">
        <LibrarySearch query={query} onQueryChange={onQueryChange} inBookmark active={isOpen} onResultOpen={onClose} />
      </div>
    </ReaderSlidePanel>
  );
}
