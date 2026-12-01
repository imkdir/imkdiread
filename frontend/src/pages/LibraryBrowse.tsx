import { useEffect, useMemo, useState } from "react";
import { AppIcon } from "../components/AppIcon";
import type { ExploreResponse, Work } from "../types";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { SearchResults } from "./SearchResults";

type Section = "showcase" | "catalogue";

const BROWSE_DELAY_MS = 5000;

export function LibraryBrowse({ inBookmark, onOpen }: { inBookmark: boolean; onOpen?: () => void }) {
  const [revealed, setRevealed] = useState(false);
  const [section, setSection] = useState<Section>("showcase");
  const [catalogueView, setCatalogueView] = useState<"list" | "cover">("list");
  const [revision, setRevision] = useState(0);
  const [showcaseVersion, setShowcaseVersion] = useState(0);
  const [pending, setPending] = useState(true);
  const [data, setData] = useState<Partial<ExploreResponse>>({});
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setRevealed(true), BROWSE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setError("");

    async function loadBooks() {
      try {
        const response = await request("/api/explore?section=" + section, { signal: controller.signal });
        const payload = await readJsonSafe<Partial<ExploreResponse> & { error?: string }>(response);
        if (controller.signal.aborted) return;
        if (!response.ok || !payload) {
          throw new Error(getApiErrorMessage(payload, "Could not load books."));
        }
        setData((current) => ({ ...current, ...payload }));
        if (section === "showcase") setShowcaseVersion((version) => version + 1);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Could not load books.");
        }
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    }

    void loadBooks();
    return () => controller.abort();
  }, [section, revision]);

  const catalogue = useMemo(() => [
    ...(data.catalogue?.with_cover ?? []),
    ...(data.catalogue?.without_cover ?? []),
  ].sort((left, right) => (left.title || left.id).localeCompare(right.title || right.id)), [data.catalogue]);
  const isShowcase = section === "showcase";
  const works = isShowcase ? data.showcase ?? [] : catalogue;

  function updateShelf(workId: string, shelved: boolean) {
    const update = (works: Work[]) => works.map((work) => work.id === workId ? { ...work, shelved } : work);
    setData((current) => ({
      showcase: current.showcase && update(current.showcase),
      catalogue: current.catalogue && {
        with_cover: update(current.catalogue.with_cover),
        without_cover: update(current.catalogue.without_cover),
      },
    }));
  }

  if (!revealed) return null;

  return (
    <section className="library-browse">
      <h2 className="library-browse__title">{isShowcase ? "Showcase" : "Catalogue"}</h2>
      <div className="library-browse__actions">
        {isShowcase ? (
          <>
            <button type="button" onClick={() => setRevision((value) => value + 1)} disabled={pending}>
              Refresh
            </button>
            <button type="button" className="library-browse__trailing" onClick={() => setSection("catalogue")}>
              Browse All
            </button>
          </>
        ) : (
          <>
            <div className="library-browse__view-switch" role="group" aria-label="Catalogue view">
              <button type="button" aria-label="List" title="List" aria-pressed={catalogueView === "list"} onClick={() => setCatalogueView("list")}>
                <AppIcon name="list" size={16} />
              </button>
              <button type="button" aria-label="Cover" title="Cover" aria-pressed={catalogueView === "cover"} onClick={() => setCatalogueView("cover")}>
                <AppIcon name="book-closed" size={16} />
              </button>
            </div>
            <button type="button" className="library-browse__trailing" onClick={() => setSection("showcase")}>Showcase</button>
          </>
        )}
      </div>
      {pending && !works.length && <p role="status">Loading books…</p>}
      {error && <p role="status">{error}</p>}
      {!pending && !error && !works.length && <p role="status">No books to show.</p>}
      {!!works.length && (
        <SearchResults
          key={isShowcase ? "showcase-" + showcaseVersion : "catalogue"}
          works={works}
          label={isShowcase ? "Suggested books" : "Catalogue books"}
          inBookmark={inBookmark}
          view={isShowcase ? "cover" : catalogueView}
          onOpen={onOpen}
          onShelve={updateShelf}
          className={isShowcase ? "library-browse__suggestions" : undefined}
        />
      )}
    </section>
  );
}
