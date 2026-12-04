import { SkeletonBlock, SkeletonLine, SkeletonStatus } from "../ui/panel";
import { Fragment, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import type { Work } from "../types";
import { AppIcon } from "../components/AppIcon";
import { updateWorkAction } from "../services/detailPageService";
import { applyGuestActivity, isGuestSession, readGuestActivity } from "../services/guestActivity";
import { ReadingProgressMeter } from "../components/ProgressBar";
import { PdfCover } from "../components/PdfCover";
import noCover from "../assets/imgs/no_cover.png";

type ResultView = "list" | "cover";

export function SearchResults({ works, label, inBookmark, onOpen, onSearch, onShelve, stagger = false, compact = false, view = "cover", pending = false }: {
  works: Work[];
  label: string;
  inBookmark: boolean;
  onOpen?: () => void;
  onSearch: (query: string) => void;
  onShelve: (workId: string, shelved: boolean) => void;
  stagger?: boolean;
  compact?: boolean;
  view?: ResultView;
  pending?: boolean;
}) {
  const guestActivity = isGuestSession() ? readGuestActivity() : null;
  return (
    <>
      {pending && <SkeletonStatus label={`Loading ${label.toLowerCase()}`} />}
      <ul className={`search-page__list${stagger ? " library-browse__suggestions" : ""}${compact ? " search-page__list--compact" : ""}`} aria-label={label} aria-busy={pending}>
        {works.map((work, index) => (
          <SearchResult
            key={work.id}
            work={guestActivity ? applyGuestActivity(work, guestActivity) : work}
            inBookmark={inBookmark}
            view={view}
            onOpen={onOpen}
            onSearch={onSearch}
            onShelve={onShelve}
            animationDelay={stagger ? `${index * 55}ms` : undefined}
          />
        ))}
        {pending && Array.from({ length: 5 }, (_, index) => (
          <li key={`pending-${index}`} className="search-page__result search-page__result--skeleton" aria-hidden="true">
            {view === "cover" && <div className="search-page__cover-wrap"><SkeletonBlock className="search-page__cover" /></div>}
            <div className="search-page__book">
              <div className="search-page__title"><SkeletonLine width={["78%", "60%", "90%"][index % 3]} /></div>
              <span className="search-page__authors"><SkeletonLine width="48%" /></span>
              {view === "cover" && <span><SkeletonLine width="24%" /></span>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function SearchResult({ work, inBookmark, onOpen, onSearch, onShelve, view, animationDelay }: {
  animationDelay?: string;
  work: Work;
  view: ResultView;
  inBookmark: boolean;
  onOpen?: () => void;
  onSearch: (query: string) => void;
  onShelve: (workId: string, shelved: boolean) => void;
}) {
  const [shelfError, setShelfError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const page = work.current_page ?? 0;
  const pages = work.page_count;
  const shelved = Boolean(work.shelved);
  const finished = work.read || (pages > 0 && page >= pages);

  function followResult(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      onOpen?.();
    }
  }

  async function toggleShelf() {
    setShelfError("");
    setIsSaving(true);
    try {
      await updateWorkAction(work.id, "shelved", !shelved, { notifyWant: !shelved });
      onShelve(work.id, !shelved);
    } catch (error) {
      setShelfError(error instanceof Error ? error.message : "Could not update your shelf.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <li className="search-page__result" style={animationDelay ? { animationDelay } : undefined}>
      {view === "cover" && (
        <div className="search-page__cover-wrap">
          <PdfCover source={work.cover_img_url || undefined} fallback={work.personal ? undefined : noCover} className="search-page__cover" />
          {finished && <AppIcon className="search-page__finished" name="check-circle-filled" size={18} title="Finished" />}
        </div>
      )}
      <div className="search-page__book">
        <Link
          className="search-page__title"
          to={"/work/" + encodeURIComponent(work.id)}
          state={work.personal ? undefined : inBookmark ? { work, from: "search-drawer" } : { work }}
          onClick={followResult}
        >
          <span className="search-page__title-text">{work.title || work.id}</span>
        </Link>
        {!!work.authors?.length && (
          <span className="search-page__authors">
            {work.authors.map((author, index) => (
              <Fragment key={author}>
                {index > 0 && ", "}
                <button type="button" onClick={() => onSearch(author)}>{author}</button>
              </Fragment>
            ))}
          </span>
        )}
        {view === "cover" && (
          pages > 0 ? (
            !finished && page > 0 ? (
              <ReadingProgressMeter page={page} total={pages} label="Reading progress" />
            ) : (
              <span>{pages} {pages === 1 ? "page" : "pages"}</span>
            )
          ) : !work.personal && !finished ? (
            <button type="button" className="search-page__shelve" aria-pressed={shelved} disabled={isSaving} onClick={() => void toggleShelf()}>
              {shelved ? "Shelved" : "Shelve"}
            </button>
          ) : null
        )}
        {shelfError && <span role="alert" className="bookmark-form__error">{shelfError}</span>}
      </div>
    </li>
  );
}
