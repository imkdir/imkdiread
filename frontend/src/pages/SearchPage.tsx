import { matchesFileBibliography, matchesWorkBibliography } from "../utils/filePresentation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { Work } from "../types";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { useLibraryBrowse } from "./useLibraryBrowse";
import { SearchResults } from "./SearchResults";
import { DiscoveryAuthors, DiscoveryQuotes, DiscoveryConversations, DiscoveryStatus, type QuoteMatch, type LocalQuoteMatch, type ConversationMatch } from "./DiscoveryResults";
import { useDiscoverySearch, type DiscoveryKind } from "../hooks/useDiscoverySearch";
import { FloatingDrawer } from "../components/FloatingDrawer";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { catalogueSearchWork } from "../services/personalCatalogue";
import { personalBookLink, personalLibraryQueues, personalWorkProgress } from "../services/personalLibrary";
import { useAuth } from "../components/AuthContext";
import { applyGuestActivity, readGuestActivity } from "../services/guestActivity";
import {
  PanelBody,
  PanelButton,
  PanelFooter,
  PanelHeader,
  PanelLayout,
  PanelNavButton,
  PanelRotationFilter,
  PanelSegmentedControl,
  PanelSurface,
  SlidePanel,
  type RotationFilterOption,
  type SegmentedOption,
} from "../ui/panel";

import { catalogueViewOptions, type CatalogueView } from "../ui/panel/catalogueViewOptions";
import { exactAuthorArtwork, type AuthorArtwork } from "../services/authorsService";
import { DropCap } from "../ui/typography/DropCap";
import { animateAuthorArtwork, consumeAuthorArtwork, peekAuthorArtwork } from "../ui/panel/authorArtworkTransition";
import "./SearchPage.css";

interface SearchFieldProps {
  query: string;
  onQueryChange: (query: string) => void;
}

type ShelfFilter = "all" | "read" | "liked" | "shelved";

const filters: ReadonlyArray<RotationFilterOption<ShelfFilter>> = [
  { id: "all", label: "All", icon: "search", iconSize: 19 },
  { id: "read", label: "Finished", icon: "check-circle-filled", iconSize: 26, tint: "var(--reader-read-tint)" },
  { id: "liked", label: "Liked", icon: "heart-filled", iconSize: 26, tint: "var(--reader-liked-tint)" },
  { id: "shelved", label: "Shelved", icon: "clock-filled", iconSize: 26, tint: "var(--reader-shelved-tint)" },
];

type ResultFilter = "all" | DiscoveryKind;
const resultFilters: ReadonlyArray<SegmentedOption<ResultFilter>> = [
  { value: "all", label: "All", icon: "search" },
  { value: "works", label: "Works", icon: "book-closed" },
  { value: "authors", label: "Authors", icon: "users" },
  { value: "quotes", label: "Quotes", icon: "quotation" },
  { value: "conversations", label: "Conversations", icon: "conversation" },
];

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
  currentWorkId,
}: SearchFieldProps & {
  inBookmark?: boolean;
  active?: boolean;
  onResultOpen?: () => void;
  currentWorkId?: string | null;
}) {
  const { user } = useAuth();
  const { snapshot, library } = usePersonalLibrary();
  const userId = user?.id;
  const [shelf, setShelf] = useState<ShelfFilter>("all");
  const [catalogueFromQuery, setCatalogueFromQuery] = useState<string | null>(null);
  const [catalogueView, setCatalogueView] = useState<CatalogueView>("grid");
  const [catalogueLetter, setCatalogueLetter] = useState("A");
  const isCatalogue = catalogueFromQuery === query;
  if (catalogueFromQuery !== null && !isCatalogue) setCatalogueFromQuery(null);
  const [results, setResults] = useState<SearchResultState>();
  const filter = filters.find(({ id }) => id === shelf) ?? filters[0];
  const term = query.trim();
  const hasSearch = !isCatalogue && (Boolean(term) || shelf !== "all");
  const searchKey = JSON.stringify([userId, shelf, term, currentWorkId]);
  const searchWithinWork = Boolean(userId && currentWorkId);
  const [selectedDomain, setDomain] = useState<ResultFilter>("all");
  const domain = !searchWithinWork && (selectedDomain === "quotes" || selectedDomain === "conversations") ? "all" : selectedDomain;
  const [authorSelection, setAuthorSelection] = useState(0);
  const [localLimit, setLocalLimit] = useState({ key: searchKey, count: 24 });
  const localCount = localLimit.key === searchKey ? localLimit.count : 24;
  const discoveryActive = active && !isCatalogue && Boolean(term);
  const pagedWorks = Boolean(term) && (shelf === "all" || Boolean(userId));
  const workPage = useDiscoverySearch<Work>("works", term, userId, discoveryActive && pagedWorks, shelf);
  const authorPage = useDiscoverySearch<AuthorArtwork>("authors", term, userId, discoveryActive);
  const quotePage = useDiscoverySearch<QuoteMatch>("quotes", term, userId, discoveryActive && searchWithinWork, undefined, currentWorkId ?? undefined);
  const conversationPage = useDiscoverySearch<ConversationMatch>("conversations", term, userId, discoveryActive && searchWithinWork, undefined, currentWorkId ?? undefined);
  const currentResults = pagedWorks ? (workPage.pending && !workPage.rows.length ? undefined : { key: searchKey, works: workPage.rows, error: workPage.error }) : results?.key === searchKey ? results : undefined;
  const showDomain = (kind: DiscoveryKind) => domain === "all" || domain === kind;
  const logicalWorkId = snapshot.catalogue.find(work => work.id === currentWorkId)?.catalogueWorkId ?? currentWorkId;
  const localQuotes: LocalQuoteMatch[] = discoveryActive && searchWithinWork ? snapshot.catalogue.filter(work => work.id === currentWorkId || work.catalogueWorkId === logicalWorkId).flatMap(work => library.localQuotes(work.id).filter(quote => quote.text.toLocaleLowerCase().includes(term.toLocaleLowerCase())).flatMap(quote => {
    const file = work.files.find(file => file.associationId === quote.sourceAssociationId);
    return file ? [{ id: `${work.id}:${file.associationId}:${quote.id}`, text: quote.text, href: personalBookLink(work.id, file) + `&page=${quote.page}`, title: file.title || work.title }] : [];
  })) : [];
  const visiblePages = [showDomain("works") && pagedWorks ? workPage : null, showDomain("authors") ? authorPage : null,
    searchWithinWork && showDomain("quotes") ? quotePage : null, searchWithinWork && showDomain("conversations") ? conversationPage : null].filter(page => page !== null);
  const remoteMore = visiblePages.some(page => page.moreAvailable && !page.error);
  const remotePending = visiblePages.some(page => page.pending);
  // Unassigned discoveries are files, not public Work search results. Keep
  // historical, explicitly edited private records reachable until migrated.
  const availablePersonal = personalLibraryQueues(snapshot).available.filter(work => work.catalogueWorkId || work.provenance !== "discovered" || work.hasLegacyRecords || personalWorkProgress(work, snapshot));
  const asSearchWork = (work: (typeof availablePersonal)[number], explicitFile?: (typeof availablePersonal)[number]["files"][number]) => {
    const available = work.files.filter(file => snapshot.items.some(item => item.sourceId === file.sourceId && item.path === file.path));
    const progress = personalWorkProgress(work, snapshot);
    const selected = explicitFile ?? available.find(file => file.associationId === progress?.associationId) ?? (available.length === 1 ? available[0] : undefined);
    return catalogueSearchWork(work, snapshot.preferences.workActivity[work.id], explicitFile ? personalWorkProgress(work, snapshot, explicitFile.associationId) : progress, selected);
  };
  const personalWorks = availablePersonal.filter((work) =>
    (isCatalogue || shelf === "all" || (work.catalogueWorkId ? work.activity : snapshot.preferences.workActivity[work.id])?.[shelf])
    && (isCatalogue ? "" : term).toLocaleLowerCase().split(/\s+/).every((word) =>
      [work.title, ...work.authors, ...(work.translators ?? []), ...(work.editors ?? []), ...work.tags, work.description, ...work.files.flatMap(file => [file.title, ...(file.authors ?? []), ...(file.translators ?? []), ...(file.editors ?? [])])].join(" ").toLocaleLowerCase().includes(word)))
    .flatMap(work => {
      const accessible = work.files.filter(file => snapshot.items.some(item => item.sourceId === file.sourceId && item.path === file.path));
      if (isCatalogue || !term || matchesWorkBibliography(work, term)) return [asSearchWork(work)];
      const matching = accessible.filter(file => matchesFileBibliography(file, term));
      return matching.length ? matching.map(file => asSearchWork(work, file)) : [asSearchWork(work)];
    });
  const noMatches = hasSearch && !term && currentResults && !currentResults.error && currentResults.works.length === 0 && !personalWorks.length;
  const showSuggestions = !isCatalogue && shelf === "all" && !term;
  const browseSection = isCatalogue ? "catalogue" : showSuggestions ? "showcase" : null;
  const browse = useLibraryBrowse(active ? browseSection : null, userId);
  const browsePersonal = browseSection === "showcase" ? availablePersonal.map(work => asSearchWork(work)).filter((work) => !work.read && (work.current_page ?? 0) > 0) : [];
  const guestActivity = !userId && browseSection === "showcase" ? readGuestActivity() : undefined;
  const browseWorks = browseSection === "showcase"
    ? browse.works.filter((work) => !(guestActivity ? applyGuestActivity(work, guestActivity).read : work.read))
    : browse.works;
  function uniqueWorks(privateWorks: Work[], hostedWorks: Work[], fileResults = false) {
    const result = new Map<string, Work>();
    for (const work of [...hostedWorks, ...privateWorks]) {
      const key = fileResults && work.personal && term && !matchesWorkBibliography(work, term) && work.display_file?.associationId && matchesFileBibliography(work.display_file, term) ? `${work.id}:${work.display_file.associationId}` : work.logical_work_id ?? work.id;
      const existing = result.get(key);
      const time = (value?: string | null) => value ? Date.parse(value.includes("T") ? value : value.replace(" ", "T") + "Z") || 0 : 0;
      if (!existing || (work.personal && matchesFileBibliography(work.display_file ?? {}, term) && !(existing.display_file && matchesFileBibliography(existing.display_file, term))) || (work.personal && !existing.personal && !Object.keys(existing.files ?? {}).length) || time(work.progress_saved_at) > time(existing.progress_saved_at)) result.set(key, work);
    }
    return [...result.values()];
  }
  const visibleBrowse = uniqueWorks(browsePersonal, browseWorks).filter(work => !isCatalogue || catalogueInitial(work.title || work.id) === catalogueLetter);
  const showingBrowse = Boolean(browseSection && active && (browse.pending || visibleBrowse.length));
  const showingSearch = Boolean(hasSearch && (term || !currentResults || currentResults.works.length || personalWorks.length));
  const hasLocalMore = (showDomain("works") && personalWorks.length > localCount) || (showDomain("quotes") && localQuotes.length > localCount);
  const canLoadMore = discoveryActive && (remoteMore || hasLocalMore);
  const moreRef = useRef<HTMLDivElement>(null);
  const loadMore = () => {
    if (hasLocalMore) setLocalLimit({ key: searchKey, count: localCount + 24 });
    for (const page of visiblePages) if (!page.error && page.moreAvailable && !page.pending) page.more();
  };

  const [authorMatch, setAuthorMatch] = useState<{ key: string; author: AuthorArtwork | null }>();
  const [failedArtwork, setFailedArtwork] = useState<string>();
  const artworkKey = JSON.stringify([userId, term]);
  const navigationIntent = !isCatalogue && active ? peekAuthorArtwork(term) : undefined;
  const [seedArtwork, setSeedArtwork] = useState<{ key: string; author: AuthorArtwork }>();
  const matchedAuthor = navigationIntent ? { id: 0, name: navigationIntent.name, avatar_img_url: navigationIntent.avatar, bio: navigationIntent.bio } : seedArtwork?.key === artworkKey ? seedArtwork.author : authorMatch?.key === artworkKey ? authorMatch.author : null;
  const artworkImageRef = useRef<HTMLImageElement>(null);
  const resultsBodyRef = useRef<HTMLDivElement>(null);
  const artwork = !isCatalogue && active && matchedAuthor?.avatar_img_url && matchedAuthor.avatar_img_url !== failedArtwork ? matchedAuthor : undefined;
  useLayoutEffect(() => {
    if (seedArtwork && seedArtwork.key !== artworkKey) setSeedArtwork(undefined);
    const image = artworkImageRef.current;
    if (!navigationIntent || !image) return;
    setDomain("works");
    setSeedArtwork({ key: artworkKey, author: { id: 0, name: navigationIntent.name, avatar_img_url: navigationIntent.avatar, bio: navigationIntent.bio } });
    consumeAuthorArtwork(navigationIntent);
    return animateAuthorArtwork(navigationIntent, image);
    // The intent is consumed in this layout commit; its identity must not
    // tear down the flight on the state update that retains its artwork.
  }, [artworkKey, active, isCatalogue, authorSelection]);
  useLayoutEffect(() => {
    const body = resultsBodyRef.current;
    if (body && artwork) { body.scrollTop = 0; body.style.setProperty("--author-bio-opacity", "1"); }
  }, [artwork?.avatar_img_url]);
  useEffect(() => {
    if (!active || isCatalogue || !term) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void exactAuthorArtwork(term, controller.signal).then(author => {
        if (!controller.signal.aborted) setAuthorMatch({ key: artworkKey, author });
      }).catch(() => { if (!controller.signal.aborted) setAuthorMatch({ key: artworkKey, author: null }); });
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [active, isCatalogue, term, artworkKey]);

  const backToSearch = () => setCatalogueFromQuery(null);

  function search(nextQuery: string) {
    if (isCatalogue) {
      backToSearch();
      setShelf("all");
    }
    if (nextQuery !== query) setDomain("all");
    onQueryChange(nextQuery);
  }

  function selectAuthor(author: AuthorArtwork) {
    search(author.name);
    setDomain("works");
    setAuthorSelection(value => value + 1);
    if (resultsBodyRef.current) resultsBodyRef.current.scrollTop = 0;
  }

  // Observe the sentinel in the actual panel scroll body. A manual button
  // remains available for keyboard access and browsers without observers.
  useEffect(() => {
    if (!canLoadMore || remotePending || !moreRef.current || !resultsBodyRef.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { observer.disconnect(); loadMore(); } }, { root: resultsBodyRef.current, rootMargin: "0px 0px 100px 0px" });
    observer.observe(moreRef.current);
    return () => observer.disconnect();
  });

  useEffect(() => {
    if (!active || !hasSearch || pagedWorks) return;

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
  }, [active, hasSearch, searchKey, shelf, term, userId, pagedWorks]);

  return (
    <PanelLayout className={`search-page${artwork ? " search-page--author" : ""}`}>
      <PanelHeader layout="search" leading={isCatalogue ? (
        <PanelNavButton aria-label="Back to search" title="Search" onClick={backToSearch} />
      ) : (
        <PanelRotationFilter options={filters} value={shelf} onChange={setShelf} labelPrefix="Library filter" />
      )}>
        {isCatalogue ? <CatalogueAlphabet value={catalogueLetter} onChange={setCatalogueLetter} /> : <input
          id={inBookmark ? "reader-search-input" : "global-search-input"}
          className="reader-panel-search"
          type="search"
          aria-label="Find in library"
          placeholder="Find in library…"
          value={query}
          onChange={(event) => search(event.target.value)}
          autoFocus={!inBookmark}
        />}
      </PanelHeader>
      <PanelBody key={isCatalogue ? `catalogue-${catalogueLetter}` : "search"} bodyRef={resultsBodyRef} gap="sm" className="search-page__results" onScroll={event => {
        const body = event.currentTarget;
        const portrait = body.querySelector<HTMLElement>(".search-page__author-artwork");
        if (portrait) body.style.setProperty("--author-bio-opacity", String(Math.max(0, 1 - Math.max(0, body.scrollTop) / (30 * 96 / 72))));
      }}>
        {artwork?.avatar_img_url && <div className="search-page__author-artwork" data-panel-chrome-reveal>
          <img ref={artworkImageRef} src={artwork.avatar_img_url} alt={artwork.name} onError={() => setFailedArtwork(artwork.avatar_img_url ?? undefined)} />
          {artwork.bio && <div className="search-page__author-bio"><DropCap text={artwork.bio} /></div>}
        </div>}
        <div key={isCatalogue ? "catalogue" : "search"} className="search-page__content" data-empty={!showingBrowse && !showingSearch || undefined}>
          {hasSearch && (!term || showDomain("works")) && currentResults?.error && <p className="search-page__status" role="status">{currentResults.error} {pagedWorks && <button type="button" onClick={workPage.more}>Retry</button>}</p>}
          {noMatches && (!term || showDomain("works")) && <p className="search-page__status" role="status">{shelf === "all" ? "No matching books." : `No matching ${filter.label.toLowerCase()} books.`}</p>}
          {browseSection && active && (
            <>
              {browse.error && <p className="search-page__status" role="status">{browse.error}</p>}
              {!browse.pending && !browse.error && !visibleBrowse.length && <p className="search-page__status" role="status">{isCatalogue ? `No books beginning with ${catalogueLetter}.` : "No books to show."}</p>}
              {(browse.pending || visibleBrowse.length > 0) && (
                <SearchResults
                  key={browseSection}
                  works={visibleBrowse}
                  prioritizeProgress={!isCatalogue}
                  sortByTitle={isCatalogue}
                  catalogueFiles={isCatalogue}
                  label={isCatalogue ? "Catalogue books" : "Suggested books"}
                  inBookmark={inBookmark}
                  view={isCatalogue ? catalogueView : "list"}
                  onOpen={onResultOpen}
                  onSearch={search}
                  pending={browse.pending && !visibleBrowse.length}
                  stagger={!isCatalogue}
                  compact={isCatalogue}
                />
              )}
            </>
          )}
          {hasSearch && (!term || showDomain("works")) && (!currentResults || Boolean(currentResults.works.length) || personalWorks.length > 0) && (
            <SearchResults
              works={uniqueWorks(term ? personalWorks.slice(0, localCount) : personalWorks, currentResults?.works ?? [], true)}
              searchQuery={term}
              pending={!currentResults}
              label={shelf === "all" ? "Search results" : `${filter.label} books`}
              inBookmark={inBookmark}
              onOpen={onResultOpen}
              onSearch={search}
            />
          )}
          {discoveryActive && showDomain("authors") && <section className="search-page__domain" aria-label="Authors">
            {authorPage.rows.length > 0 && <DiscoveryAuthors rows={authorPage.rows} onSelect={selectAuthor} />}
            <DiscoveryStatus pending={authorPage.pending} error={authorPage.error} label="Authors" onRetry={authorPage.more} />
          </section>}
          {discoveryActive && searchWithinWork && showDomain("quotes") && <section className="search-page__domain" aria-label="Quotes">
            {(quotePage.rows.length > 0 || localQuotes.length > 0) && <DiscoveryQuotes rows={quotePage.rows} local={localQuotes.slice(0, localCount)} preview={Boolean(snapshot.preferences.usePreviewForSharedQuotes)} onOpen={onResultOpen} />}
            <DiscoveryStatus pending={quotePage.pending} error={quotePage.error} label="Quotes" onRetry={quotePage.more} />
          </section>}
          {discoveryActive && searchWithinWork && showDomain("conversations") && <section className="search-page__domain" aria-label="Conversations">
            {conversationPage.rows.length > 0 && <DiscoveryConversations rows={conversationPage.rows} query={term} onOpen={onResultOpen} />}
            <DiscoveryStatus pending={conversationPage.pending} error={conversationPage.error} label="Conversations" onRetry={conversationPage.more} />
          </section>}
          {discoveryActive && (canLoadMore || remotePending) && <div ref={moreRef} className="search-page__more">
            <PanelButton variant="borderless" disabled={remotePending || !canLoadMore} title="More" onClick={loadMore}>{remotePending ? "Loading…" : "Load more"}</PanelButton>
          </div>}
        </div>
      </PanelBody>
      <PanelFooter
        leading={
          isCatalogue ? (
            <PanelButton variant="icon" icon="search" iconSize={19} aria-label="Back to search" title="Search" onClick={backToSearch} />
          ) : term ? undefined : (
            <PanelButton variant="icon" icon="books-vertical" iconSize={19} aria-label="Browse all" title="Catalogue" onClick={() => { setCatalogueLetter("A"); setCatalogueFromQuery(query); }} />
          )
        }
        trailing={
          isCatalogue ? (
            <PanelSegmentedControl
              aria-label="Catalogue view"
              options={catalogueViewOptions}
              value={catalogueView}
              onChange={setCatalogueView}
            />
          ) : term ? (
            <PanelSegmentedControl aria-label="Search results" options={searchWithinWork ? resultFilters : resultFilters.filter(option => option.value !== "quotes" && option.value !== "conversations")} value={domain} onChange={value => {
              setDomain(value);
              if (resultsBodyRef.current) resultsBodyRef.current.scrollTop = 0;
            }} />
          ) : showSuggestions ? (
            <PanelButton
              variant="icon"
              icon="retry"
              iconSize={19}
              aria-label="Refresh suggestions"
              title="Refresh"
              onClick={browse.refresh}
              disabled={browse.pending}
            />
          ) : undefined
        }
      />
    </PanelLayout>
  );
}

const catalogueLetters = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ#");
function catalogueInitial(title: string) {
  const initial = title.trim().normalize("NFD").replace(/\p{M}/gu, "").charAt(0).toUpperCase();
  return /^[A-Z]$/.test(initial) ? initial : "#";
}

function CatalogueAlphabet({ value, onChange }: { value: string; onChange: (letter: string) => void }) {
  return <div className="catalogue-alphabet" role="group" aria-label="Filter Catalogue by title initial">
    {catalogueLetters.map(letter => <PanelButton key={letter} variant="bordered" size="sm"
      aria-label={letter === "#" ? "Other titles" : letter} aria-pressed={value === letter}
      onClick={() => onChange(letter)}>{letter}</PanelButton>)}
  </div>;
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
  currentWorkId?: string | null;
  onToggle: () => void;
  onClose: () => void;
}

export function SearchDrawer({ isOpen, onToggle, onClose, query, onQueryChange, currentWorkId }: SearchDrawerProps) {
  return (
    <SlidePanel kind="search" size="standard" mode={isOpen ? "open" : "closed"} onToggle={onToggle} onClose={onClose}>
      <PanelSurface className="reader-search">
        <LibrarySearch query={query} onQueryChange={onQueryChange} inBookmark active={isOpen} onResultOpen={onClose} currentWorkId={currentWorkId} />
      </PanelSurface>
    </SlidePanel>
  );
}
