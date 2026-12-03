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

export function SearchResults({ works, label, inBookmark, onOpen, onSearch, onShelve, stagger = false, compact = false, view = "cover", catalogueReview = false }: {
  works: Work[];
  label: string;
  inBookmark: boolean;
  onOpen?: () => void;
  onSearch: (query: string) => void;
  onShelve: (workId: string, shelved: boolean) => void;
  stagger?: boolean;
  compact?: boolean;
  view?: ResultView;
  catalogueReview?: boolean;
}) {
  const guestActivity = isGuestSession() ? readGuestActivity() : null;
  return (
    <ul className={`search-page__list${stagger ? " library-browse__suggestions" : ""}${compact ? " search-page__list--compact" : ""}`} aria-label={label}>
      {works.map((work, index) => (
        <SearchResult
          key={work.id}
          work={guestActivity ? applyGuestActivity(work, guestActivity) : work}
          inBookmark={inBookmark}
          catalogueReview={catalogueReview}
          view={view}
          onOpen={onOpen}
          onSearch={onSearch}
          onShelve={onShelve}
          animationDelay={stagger ? `${index * 55}ms` : undefined}
        />
      ))}
    </ul>
  );
}

function SearchResult({ work, inBookmark, catalogueReview, onOpen, onSearch, onShelve, view, animationDelay }: {
  animationDelay?: string;
  work: Work;
  view: ResultView;
  catalogueReview: boolean;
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
      {view === "cover" && <PdfCover source={work.cover_img_url || undefined} fallback={work.personal ? undefined : noCover} className="search-page__cover" />}
      <div className="search-page__book">
        <Link
          className="search-page__title"
          to={"/work/" + encodeURIComponent(work.id)}
          state={work.personal ? catalogueReview ? { catalogueReview: true } : undefined : inBookmark ? { work, from: "search-drawer" } : { work }}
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
        {view === "cover" && !work.personal && (
          finished ? (
            <AppIcon className="search-page__finished" name="check-circle-filled" size={20} title="Finished" />
          ) : pages > 0 ? (
            page > 0 ? (
              <ReadingProgressMeter page={page} total={pages} label="Reading progress" />
            ) : (
              <span>{pages} {pages === 1 ? "page" : "pages"}</span>
            )
          ) : (
            <button type="button" className="search-page__shelve" aria-pressed={shelved} disabled={isSaving} onClick={() => void toggleShelf()}>
              {shelved ? "Shelved" : "Shelve"}
            </button>
          )
        )}
        {shelfError && <span role="alert" className="bookmark-form__error">{shelfError}</span>}
      </div>
    </li>
  );
}
