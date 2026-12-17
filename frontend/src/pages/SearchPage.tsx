import { CollectionSearch } from "../ui/collection";
import { QueryLifecycle } from "../application/queryLifecycle";
import { queryRevision } from "../application/queryInvalidation";
import { itemKey } from "../domain/fileAssociations";
import { matchesFileBibliography, matchesWorkBibliography, publicationCounts, singlePublicationPageCount } from "../domain/publication";
import { catalogueSearchWork, catalogueAssociationIndex } from "../application/catalogueProjection";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { Work } from "../types";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { useLibraryBrowse } from "./useLibraryBrowse";
import { ConversationSearch } from "./ConversationSearch";
import { SearchResults } from "./SearchResults";
import { useWorkSearch } from "../hooks/useWorkSearch";
import { FloatingDrawer } from "../ui/panel";
import { CollectionEmpty } from "../ui/collection";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { PersonalAPIError } from "../services/personalCatalogue";
import { personalLibraryQueues, personalWorkProgress } from "../services/personalLibrary";
import { useAuth } from "../components/AuthContext";
import { applyGuestActivity, readGuestActivity } from "../services/guestActivity";
import {
  PanelBody,
  PanelButton,
  PanelFooter,
  PanelHeader,
  PanelIssue,
  PanelLayout,
  PanelNavButton,
  PanelRotationFilter,
  PanelSegmentedControl,
  PanelSurface,
  SlidePanel,
  type RotationFilterOption,
} from "../ui/panel";
import { catalogueViewOptions, type CatalogueView } from "../components/catalogueViewOptions";
import { exactAuthorArtwork, type AuthorArtwork } from "../services/authorsService";
import { AuthorsDashboard } from "../components/AuthorsDashboard";
import { DropCap } from "../ui/typography";
import { animateAuthorArtwork, consumeAuthorArtwork, peekAuthorArtwork } from "../components/authorArtworkTransition";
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
  const { user, scope } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const userId = user?.id;
  const [conversationSession, setConversationSession] = useState<number>();
  const [shelf, setShelf] = useState<ShelfFilter>("all");
  const [catalogueFromQuery, setCatalogueFromQuery] = useState<string | null>(null);
  const [catalogueView, setCatalogueView] = useState<CatalogueView>("grid");
  const [catalogueLetter, setCatalogueLetter] = useState("A");
  const isCatalogue = catalogueFromQuery === query;
  if (catalogueFromQuery !== null && !isCatalogue) setCatalogueFromQuery(null);
  const [results, setResults] = useState<SearchResultState>();
  const searchRevision = queryRevision(scope, "workSearch");
  const artworkRevision = queryRevision(scope, "authorArtwork");
  const catalogueRevision = useSyncExternalStore(searchRevision.subscribe, searchRevision.getSnapshot);
  const authorRevision = useSyncExternalStore(artworkRevision.subscribe, artworkRevision.getSnapshot);
  const filter = filters.find(({ id }) => id === shelf) ?? filters[0];
  const term = query.trim();
  const hasSearch = !isCatalogue && (Boolean(term) || shelf !== "all");
  const searchKey = JSON.stringify([scope.generation, shelf, term]);
  const [localLimit, setLocalLimit] = useState({ key: searchKey, count: 24 });
  const localCount = localLimit.key === searchKey ? localLimit.count : 24;
  const searchActive = active && !isCatalogue && Boolean(term);
  const pagedWorks = Boolean(term) && (shelf === "all" || Boolean(userId));
  const workPage = useWorkSearch(term, scope, searchActive && pagedWorks, shelf, catalogueRevision);
  const currentResults = pagedWorks ? (!workPage.ready ? undefined : { key: searchKey, works: workPage.rows, error: workPage.error }) : results?.key === searchKey ? results : undefined;
  const remoteMore = pagedWorks && workPage.moreAvailable && !workPage.error;
  const remotePending = pagedWorks && workPage.pending;
  const logicalFiles = catalogueAssociationIndex(snapshot.catalogue).logicalByFileId;
  const availablePaths = new Set(snapshot.items.filter(item => item.media === "pdf").map(item => itemKey(item.sourceId, item.path)));
  // A retained private membership is not another search identity for a PDF
  // already associated with a logical Work. Keep unassociated files in mixed
  // legacy memberships searchable without changing their stored records.
  const availablePersonal = personalLibraryQueues(snapshot).available.flatMap(work => {
    if (work.catalogueWorkId) return [work];
    const files = work.files.filter(file => !logicalFiles.has(file.fileId));
    if (!files.some(file => availablePaths.has(itemKey(file.sourceId, file.path)))) return [];
    const candidate = files.length === work.files.length ? work : { ...work, files };
    return candidate.provenance !== "discovered" || candidate.hasLegacyRecords || personalWorkProgress(candidate, snapshot) ? [candidate] : [];
  });
  const asSearchWork = (work: (typeof availablePersonal)[number], explicitFile?: (typeof availablePersonal)[number]["files"][number]) => {
    const available = work.files.filter(file => availablePaths.has(itemKey(file.sourceId, file.path)));
    const progress = personalWorkProgress(work, snapshot);
    const selected = explicitFile ?? available.find(file => file.associationId === progress?.associationId) ?? (available.length === 1 || !work.catalogueWorkId ? available[0] : undefined);
    return catalogueSearchWork(work, snapshot.preferences.workActivity[work.id], explicitFile ? personalWorkProgress(work, snapshot, explicitFile.associationId) : progress, selected);
  };
  // A personal snapshot is a candidate source, not an independently admitted
  // search page. Wait for the first hosted response (or terminal error) before
  // merging it, so the initial rows share the final hosted-first ordering.
  const personalWorks = !hasSearch || !currentResults ? [] : availablePersonal.filter((work) =>
    (isCatalogue || shelf === "all" || (work.catalogueWorkId ? work.activity : snapshot.preferences.workActivity[work.id])?.[shelf])
    && (isCatalogue ? "" : term).toLocaleLowerCase().split(/\s+/).every((word) =>
      [work.title, ...work.authors, ...(work.translators ?? []), ...(work.editors ?? []), ...work.tags, work.description, ...work.files.flatMap(file => [file.title, ...(file.authors ?? []), ...(file.translators ?? []), ...(file.editors ?? [])])].join(" ").toLocaleLowerCase().includes(word)))
    .flatMap(work => {
      const accessible = work.files.filter(file => availablePaths.has(itemKey(file.sourceId, file.path)));
      if (isCatalogue || !term || matchesWorkBibliography(work, term)) return [asSearchWork(work)];
      const matching = accessible.filter(file => matchesFileBibliography(file, term));
      return matching.length ? matching.map(file => asSearchWork(work, file)) : [asSearchWork(work)];
    });
  const noMatches = hasSearch && !term && currentResults && !currentResults.error && currentResults.works.length === 0 && !personalWorks.length;
  const searchingConversations = active && userId && conversationSession === scope.generation && !term && !isCatalogue;
  if (conversationSession !== undefined && !searchingConversations) setConversationSession(undefined);
  const showSuggestions = !searchingConversations && !isCatalogue && shelf === "all" && !term;
  const browseSection = isCatalogue ? "catalogue" : showSuggestions ? "showcase" : null;
  const browse = useLibraryBrowse(browseSection, scope, active);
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
    // Preserve the navigation winner, but a linked Work's extent includes the
    // current hosted associations and this account's private associations.
    // Use the live hosted response when present, not the cached membership copy.
    const hostedById = new Map(hostedWorks.map(work => [work.id, work]));
    const linkedById = new Map(snapshot.catalogue.filter(work => work.catalogueWorkId).map(work => [work.catalogueWorkId!, work]));
    return [...result.values()].map(work => {
      if (!userId || !snapshot.catalogueReady) return work;
      const logicalId = work.logical_work_id ?? work.id;
      const linked = linkedById.get(logicalId);
      const hosted = hostedById.get(logicalId);
      if (!linked || !hosted?.file_associations) return work;
      return { ...work, publication_counts: publicationCounts({ volumes: hosted.volumes, file_associations: hosted.file_associations }, linked.files),
        publication_page_count: singlePublicationPageCount(hosted.file_associations, linked.files) };
    });
  }
  const visibleBrowse = uniqueWorks(browsePersonal, browseWorks).filter(work => !isCatalogue || catalogueInitial(work.title || work.id) === catalogueLetter);
  const showingBrowse = Boolean(browseSection && (browse.pending || visibleBrowse.length));
  const showingSearch = Boolean(hasSearch && (term || !currentResults || currentResults.works.length || personalWorks.length));
  const hasLocalMore = personalWorks.length > localCount;
  const canLoadMore = searchActive && (remoteMore || hasLocalMore);
  const moreRef = useRef<HTMLDivElement>(null);
  const loadMore = () => {
    if (hasLocalMore) setLocalLimit({ key: searchKey, count: localCount + 24 });
    if (remoteMore && !remotePending) workPage.more();
  };

  const [authorMatch, setAuthorMatch] = useState<{ key: string; author: AuthorArtwork | null }>();
  const [editingAuthor, setEditingAuthor] = useState<{ key: string; author: AuthorArtwork }>();
  const [failedArtwork, setFailedArtwork] = useState<string>();
  const artworkKey = JSON.stringify([scope.generation, term]);
  if (editingAuthor && (editingAuthor.key !== artworkKey || user?.role !== "admin")) {
    setEditingAuthor(undefined);
  }
  const navigationIntent = !isCatalogue && active ? peekAuthorArtwork(term) : undefined;
  const [seedArtwork, setSeedArtwork] = useState<{ key: string; author: AuthorArtwork }>();
  if (seedArtwork && seedArtwork.key !== artworkKey) setSeedArtwork(undefined);
  const matchedAuthor = navigationIntent ? { id: 0, name: navigationIntent.name, avatar_img_url: navigationIntent.avatar, bio: navigationIntent.bio } : seedArtwork?.key === artworkKey ? seedArtwork.author : authorMatch?.key === artworkKey ? authorMatch.author : null;
  const artworkImageRef = useRef<HTMLImageElement>(null);
  const resultsBodyRef = useRef<HTMLDivElement>(null);
  const artwork = !isCatalogue && matchedAuthor?.avatar_img_url && matchedAuthor.avatar_img_url !== failedArtwork ? matchedAuthor : undefined;
  const startAuthorArtworkFlight = useEffectEvent(() => {
    const image = artworkImageRef.current;
    if (!navigationIntent || !image) return;
    const seeded = { key: artworkKey, author: { id: 0, name: navigationIntent.name, avatar_img_url: navigationIntent.avatar, bio: navigationIntent.bio } };
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) setSeedArtwork(seeded); });
    consumeAuthorArtwork(navigationIntent);
    const stopFlight = animateAuthorArtwork(navigationIntent, image);
    return () => { cancelled = true; stopFlight?.(); };
  });
  // The intent is consumed in this layout commit; its identity must not
  // tear down the flight on the state update that retains its artwork.
  useLayoutEffect(() => startAuthorArtworkFlight(), [artworkKey, active, isCatalogue]);
  const hasArtwork = Boolean(artwork);
  useLayoutEffect(() => {
    const body = resultsBodyRef.current;
    if (body && hasArtwork) { body.scrollTop = 0; body.style.setProperty("--author-bio-opacity", "1"); }
  }, [artworkKey, hasArtwork]);
  useLayoutEffect(() => {
    if (!active || isCatalogue || !term) return;
    const owner = new QueryLifecycle({
      scope, key: artworkKey, retrieve: signal => exactAuthorArtwork(term, signal),
      publish: author => { setAuthorMatch({ key: artworkKey, author }); setSeedArtwork(undefined); },
      publishError: error => {
        if (error instanceof PersonalAPIError && (error.status === 401 || error.status === 403)) {
          setAuthorMatch({ key: artworkKey, author: null }); setSeedArtwork(undefined);
        }
      },
    });
    const timer = window.setTimeout(() => void owner.load(), 300);
    return () => { window.clearTimeout(timer); owner.cancel(); };
  }, [scope, active, isCatalogue, term, artworkKey, authorRevision]);

  const backToSearch = () => setCatalogueFromQuery(null);

  function search(nextQuery: string) {
    if (isCatalogue) {
      backToSearch();
      setShelf("all");
    }
    onQueryChange(nextQuery);
  }

  // Observe the sentinel in the actual panel scroll body. A manual button
  // remains available for keyboard access and browsers without observers.
  useEffect(() => {
    if (!canLoadMore || remotePending || !moreRef.current || !resultsBodyRef.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { observer.disconnect(); loadMore(); } }, { root: resultsBodyRef.current, rootMargin: "0px 0px 100px 0px" });
    observer.observe(moreRef.current);
    return () => observer.disconnect();
  });

  const [prevSearchRun, setPrevSearchRun] = useState({ active, hasSearch, pagedWorks, searchKey, catalogueRevision });
  if (prevSearchRun.active !== active || prevSearchRun.hasSearch !== hasSearch ||
      prevSearchRun.pagedWorks !== pagedWorks || prevSearchRun.searchKey !== searchKey ||
      prevSearchRun.catalogueRevision !== catalogueRevision) {
    setPrevSearchRun({ active, hasSearch, pagedWorks, searchKey, catalogueRevision });
    setResults(previous => previous?.key === searchKey
      ? (!active || !hasSearch || pagedWorks ? previous : { ...previous, error: undefined })
      : undefined);
  }

  useLayoutEffect(() => {
    if (!active || !hasSearch || pagedWorks) return;
    const owner = new QueryLifecycle<Work[]>({
      scope, key: searchKey,
      retrieve: async signal => {
        const params = new URLSearchParams({ q: term });
        let path: string;
        let init: RequestInit & { signal: AbortSignal } = { signal };
        if (shelf !== "all" && !userId) {
          const workIds = readGuestActivity().filter(work => work[shelf]).map(({ workId }) => workId);
          if (!workIds.length) return [];
          path = "/api/search";
          init = { method: "POST", body: JSON.stringify({ q: term, workIds }), signal };
        } else {
          if (shelf !== "all") params.set("shelf", shelf);
          path = "/api/search?" + params;
        }
        return requestBody(path, init, async response => {
          const data = await readJsonSafe<{ error?: string; results?: Work[] }>(response);
          if (!response.ok || !data) throw new PersonalAPIError(getApiErrorMessage(data, "Search failed."), response.status);
          return data.results ?? [];
        });
      },
      publish: works => setResults({ key: searchKey, works }),
      publishError: error => {
        const denied = error instanceof PersonalAPIError && (error.status === 401 || error.status === 403);
        setResults(previous => ({ key: searchKey, works: !denied && previous?.key === searchKey ? previous.works : [],
          error: error instanceof Error && error.message ? error.message : "Search failed." }));
      },
    });
    const timer = window.setTimeout(() => void owner.load(), term ? 300 : 0);
    return () => { window.clearTimeout(timer); owner.cancel(); };
  }, [scope, active, hasSearch, searchKey, shelf, term, userId, pagedWorks, catalogueRevision]);

  if (searchingConversations) return <ConversationSearch key={scope.generation} scope={scope} inBookmark={inBookmark}
    onBack={() => setConversationSession(undefined)} onOpen={onResultOpen} />;

  // Keep Search state in its owner while showing the same editor as Profile.
  if (editingAuthor && user?.role === "admin" && !isCatalogue && editingAuthor.key === artworkKey) {
    return <AuthorsDashboard key={editingAuthor.author.id} active={active} directAuthor={editingAuthor.author}
      onBack={() => setEditingAuthor(undefined)} onAuthorSaved={author => {
        setSeedArtwork(undefined);
        setAuthorMatch({ key: JSON.stringify([scope.generation, author.name]), author });
        onQueryChange(author.name);
      }} />;
  }

  return (
    <PanelLayout className={`search-page${artwork ? " search-page--author" : ""}`}>
      <PanelHeader layout="search" trailing={!isCatalogue && user?.role === "admin" && matchedAuthor && matchedAuthor.id > 0 ? <PanelButton variant="icon" bordered icon="pencil-square" aria-label="Edit Author" title="Edit" onClick={() => setEditingAuthor({ key: artworkKey, author: matchedAuthor })} /> : undefined} leading={isCatalogue ? (
        <PanelNavButton aria-label="Back to search" title="Search" onClick={backToSearch} />
      ) : (
        <PanelRotationFilter options={filters} value={shelf} onChange={setShelf} labelPrefix="Library filter" />
      )}>
        {isCatalogue ? <CatalogueAlphabet value={catalogueLetter} onChange={setCatalogueLetter} /> : <CollectionSearch
          id={inBookmark ? "reader-search-input" : "global-search-input"}
          aria-label="Find in library"
          placeholder="Find in library…"
          value={query}
          onValueChange={search}
          autoFocus={!inBookmark}
        />}
      </PanelHeader>
      {hasSearch && currentResults?.error && <PanelIssue key={currentResults.error} message={currentResults.error} dismissible={!pagedWorks}
        action={pagedWorks ? <PanelButton variant="text" size="sm" onClick={workPage.retry}>Retry</PanelButton> : undefined} />}
      {browseSection && browse.error && <PanelIssue key={browse.error} message={browse.error} dismissible={false}
        action={<PanelButton variant="text" size="sm" onClick={browse.refresh}>Retry</PanelButton>} />}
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
          {noMatches && <CollectionEmpty>{shelf === "all" ? "No matching books." : `No matching ${filter.label.toLowerCase()} books.`}</CollectionEmpty>}
          {browseSection && (
            <>
              {!browse.pending && !browse.error && !visibleBrowse.length && <CollectionEmpty>{isCatalogue ? `No books beginning with ${catalogueLetter}.` : "No books to show."}</CollectionEmpty>}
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
          {hasSearch && (!currentResults || Boolean(currentResults.works.length) || personalWorks.length > 0) && (
            <SearchResults
              works={uniqueWorks(term ? personalWorks.slice(0, localCount) : personalWorks, currentResults?.works ?? [], true)}
              searchQuery={term}
              pending={!currentResults || (remotePending && Boolean(currentResults.works.length))}
              label={shelf === "all" ? "Search results" : `${filter.label} books`}
              inBookmark={inBookmark}
              onOpen={onResultOpen}
              onSearch={search}
            />
          )}
          {hasSearch && term && currentResults && ((pagedWorks && workPage.moreAvailable && workPage.rows.length > 0) || hasLocalMore || remotePending) && <div ref={moreRef} className="search-page__more">
            <PanelButton variant="borderless" loading={remotePending} disabled={!canLoadMore} title="More" onClick={loadMore}>Load more</PanelButton>
          </div>}
        </div>
      </PanelBody>
      {(!term || isCatalogue) && <PanelFooter
        leading={
          isCatalogue ? (
            <PanelButton variant="icon" icon="search" iconSize={19} aria-label="Back to search" title="Search" onClick={backToSearch} />
          ) : term ? undefined : (
            <>
              <PanelButton variant="icon" icon="books-vertical" iconSize={19} aria-label="Browse all" title="Catalogue" onClick={() => { setCatalogueLetter("A"); setCatalogueFromQuery(query); }} />
              {userId && <PanelButton variant="icon" icon="conversation" aria-label="Search conversations" title="Search conversations"
                onClick={() => setConversationSession(scope.generation)} />}
            </>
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
          ) : showSuggestions ? (
            <PanelButton
              variant="icon"
              icon="retry"
              iconSize={19}
              aria-label="Refresh suggestions"
              title="Refresh"
              onClick={browse.refresh}
              loading={browse.pending}
            />
          ) : undefined
        }
      />}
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
  onToggle: () => void;
  onClose: () => void;
}

export function SearchDrawer({ isOpen, onToggle, onClose, query, onQueryChange }: SearchDrawerProps) {
  return (
    <SlidePanel kind="search" size="standard" mode={isOpen ? "open" : "closed"} onToggle={onToggle} onClose={onClose}>
      <PanelSurface className="reader-search">
        <LibrarySearch query={query} onQueryChange={onQueryChange} inBookmark active={isOpen} onResultOpen={onClose} />
      </PanelSurface>
    </SlidePanel>
  );
}
