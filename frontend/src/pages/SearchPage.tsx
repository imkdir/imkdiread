import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { Work } from "../types";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { LibraryBrowse } from "./LibraryBrowse";
import { SearchResults } from "./SearchResults";
import { FloatingDrawer } from "../components/FloatingDrawer";
import { ReaderSlidePanel } from "../components/ReaderEdgeBookmarks";

import "./SearchPage.css";

interface SearchFieldProps {
  query: string;
  onQueryChange: (query: string) => void;
}

interface SearchResultState {
  term: string;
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
  const [results, setResults] = useState<SearchResultState>();
  const term = query.trim();
  const currentResults = term && results?.term === term ? results : undefined;
  const noMatches = currentResults && !currentResults.error && currentResults.works.length === 0;

  useEffect(() => {
    if (!term) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await request("/api/search?q=" + encodeURIComponent(term), {
          signal: controller.signal,
        });
        const data = await readJsonSafe<{ error?: string; results?: Work[] }>(response);
        if (!response.ok) {
          throw new Error(getApiErrorMessage(data, "Search failed."));
        }
        if (!controller.signal.aborted) {
          setResults({ term, works: data?.results ?? [] });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setResults({
            term,
            works: [],
            error: error instanceof Error && error.message ? error.message : "Search failed.",
          });
        }
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term]);

  return (
    <div className="search-page">
      <input
        id={inBookmark ? "reader-search-input" : "global-search-input"}
        className="search-page__input"
        type="search"
        aria-label="Search library"
        placeholder="Search by title, author, or tag"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        autoFocus={!inBookmark}
      />
      <div className="search-page__results">
        {term && !currentResults && <p role="status">Searching…</p>}
        {currentResults?.error && <p role="status">{currentResults.error}</p>}
        {noMatches && <p role="status">No matching books.</p>}
        {active && (!term || noMatches) && (
          <LibraryBrowse key={term} inBookmark={inBookmark} onOpen={onResultOpen} onSearch={onQueryChange} />
        )}
        {!!currentResults?.works.length && (
          <SearchResults
            works={currentResults.works}
            label="Search results"
            inBookmark={inBookmark}
            onOpen={onResultOpen}
            onSearch={onQueryChange}
            onShelve={(workId, shelved) => {
              setResults((previous) => previous && {
                ...previous,
                works: previous.works.map((work) => work.id === workId ? { ...work, shelved } : work),
              });
            }}
          />
        )}
      </div>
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
    <ReaderSlidePanel kind="search" mode={isOpen ? "open" : "closed"} onToggle={onToggle}>
      <div className="reader-panel-surface reader-search">
        <LibrarySearch query={query} onQueryChange={onQueryChange} inBookmark active={isOpen} onResultOpen={onClose} />
      </div>
    </ReaderSlidePanel>
  );
}
