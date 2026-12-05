import { SkeletonBlock, SkeletonLine, SkeletonStatus } from "../ui/panel";
import type { MouseEvent } from "react";
import { Link } from "react-router-dom";
import type { Work, CatalogueFileDetails } from "../types";
import { AppIcon } from "../components/AppIcon";
import { applyGuestActivity, isGuestSession, readGuestActivity } from "../services/guestActivity";
import { ReadingCoverProgress } from "../components/ReadingProgress";
import { PdfCover } from "../components/PdfCover";
import { bibliographicResults, bibliographicResultPresentation } from "../utils/bibliographicResults";
import { ContributorLinks } from "../components/ContributorLinks";
import noCover from "../assets/imgs/no_cover.png";

type ResultView = "list" | "cover";

export function SearchResults({ works, label, inBookmark, onOpen, onSearch, stagger = false, compact = false, view = "cover", pending = false, prioritizeProgress = false, sortByTitle = false, catalogueFiles = false, searchQuery }: {
  works: Work[];
  label: string;
  inBookmark: boolean;
  onOpen?: () => void;
  onSearch: (query: string) => void;
  stagger?: boolean;
  compact?: boolean;
  view?: ResultView;
  pending?: boolean;
  prioritizeProgress?: boolean;
  sortByTitle?: boolean;
  catalogueFiles?: boolean;
  searchQuery?: string;
}) {
  const guestActivity = isGuestSession() ? readGuestActivity() : null;
  const displayWorks = guestActivity ? works.map((work) => applyGuestActivity(work, guestActivity)) : works;
  const rows = bibliographicResults(displayWorks, { prioritizeProgress, sortByTitle, catalogueFiles, searchQuery });
  return (
    <>
      {pending && <SkeletonStatus label={`Loading ${label.toLowerCase()}`} />}
      <ul className={`search-page__list${stagger ? " library-browse__suggestions" : ""}${compact ? " search-page__list--compact" : ""}`} aria-label={label} aria-busy={pending}>
        {rows.map(({work, file, workOnly}, index) => (
          <SearchResult
            key={JSON.stringify([work.id, workOnly ? null : file?.id ?? work.display_file?.associationId])}
            work={work}
            file={file}
            workOnly={workOnly}
            catalogue={catalogueFiles}
            inBookmark={inBookmark}
            view={view}
            onOpen={onOpen}
            onSearch={onSearch}
            animationDelay={stagger ? `${index * 55}ms` : undefined}
          />
        ))}
        {pending && Array.from({ length: 5 }, (_, index) => (
          <li key={`pending-${index}`} className={`search-page__result search-page__result--skeleton${catalogueFiles ? " search-page__result--catalogue" : ""}`} aria-hidden="true">
            {view === "cover" && <div className="search-page__cover-wrap"><SkeletonBlock className="search-page__cover" /></div>}
            <div className="search-page__book">
              <div className="search-page__title"><SkeletonLine width={["78%", "60%", "90%"][index % 3]} /></div>
              {!catalogueFiles && <span><SkeletonLine width="64%" /></span>}
              {!catalogueFiles && <span className="search-page__authors"><SkeletonLine width="48%" /></span>}
              {catalogueFiles && <span><SkeletonLine width="24%" /></span>}
            </div>
            {catalogueFiles && <span className="search-page__catalogue-author"><SkeletonLine width="8ch" /></span>}
          </li>
        ))}
      </ul>
    </>
  );
}

function SearchResult({ work, file, workOnly, catalogue, inBookmark, onOpen, onSearch, view, animationDelay }: {
  animationDelay?: string;
  work: Work;
  file?: CatalogueFileDetails;
  workOnly: boolean;
  catalogue: boolean;
  view: ResultView;
  inBookmark: boolean;
  onOpen?: () => void;
  onSearch: (query: string) => void;
}) {
  const { associationId, publication, subtitle, extent, finished, hasProgress, page, total, cover } = bibliographicResultPresentation(work, file, workOnly, noCover);
  const authors = publication.authors;
  const showCover = view === "cover" || hasProgress;

  function followResult(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      onOpen?.();
    }
  }

  return (
    <li className={`search-page__result${catalogue ? " search-page__result--catalogue" : ""}${view === "list" ? " search-page__result--list" : ""}`} style={animationDelay ? { animationDelay } : undefined}>
      {showCover && (
        <div className="search-page__cover-wrap">
          <PdfCover {...cover} className="search-page__cover" />
          {hasProgress && <ReadingCoverProgress page={page} total={total} />}
          {finished && <AppIcon className="search-page__finished" name="check-circle-filled" size={18} title="Finished" />}
        </div>
      )}
      <div className="search-page__book">
        <Link
          className="search-page__title"
          to={"/work/" + encodeURIComponent(work.id) + (associationId ? `?association=${encodeURIComponent(associationId)}` : "")}
          replace={false}
          state={{ openBookInfo: true, ...(work.personal ? {} : { work, ...(inBookmark ? { from: "search-drawer" } : {}) }) }}
          onClick={followResult}
        >
          <span className="search-page__title-text">{publication.title}</span>
        </Link>
        {subtitle && <span>{subtitle}</span>}
        {!catalogue && !!authors?.length && (
          <span className="search-page__authors">
            <ContributorLinks names={authors} onSelect={onSearch} />
          </span>
        )}
        {extent && <span>{extent}</span>}
      </div>
      {catalogue && authors[0] && <span className="search-page__catalogue-author"><button type="button" onClick={() => onSearch(authors[0])}>{authors[0]}</button></span>}
    </li>
  );
}
