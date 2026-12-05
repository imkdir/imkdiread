import { SkeletonBlock, SkeletonLine, SkeletonStatus } from "../ui/panel";
import { Fragment, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import type { Work, CatalogueFileDetails } from "../types";
import { AppIcon } from "../components/AppIcon";
import { applyGuestActivity, isGuestSession, readGuestActivity } from "../services/guestActivity";
import { ReadingCoverProgress } from "../components/ReadingProgress";
import { PdfCover } from "../components/PdfCover";
import { bibliographicResults, bibliographicResultPresentation, type BibliographicResult } from "../utils/bibliographicResults";
import { publicationPresentation } from "../utils/filePresentation";
import { ContributorLinks } from "../components/ContributorLinks";
import noCover from "../assets/imgs/no_cover.png";

type ResultView = "list" | "text";

export function SearchResults({ works, label, inBookmark, onOpen, onSearch, stagger = false, compact = false, view = "list", pending = false, prioritizeProgress = false, sortByTitle = false, catalogueFiles = false, searchQuery }: {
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
  if (catalogueFiles && view === "text") {
    return <CatalogueText rows={rows} label={label} pending={pending} inBookmark={inBookmark} onOpen={onOpen} />;
  }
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
            onOpen={onOpen}
            onSearch={onSearch}
            animationDelay={stagger ? `${index * 55}ms` : undefined}
          />
        ))}
        {pending && Array.from({ length: 5 }, (_, index) => (
          <li key={`pending-${index}`} className={`search-page__result search-page__result--skeleton${catalogueFiles ? " search-page__result--catalogue" : ""}`} aria-hidden="true">
            <div className="search-page__cover-wrap"><SkeletonBlock className="search-page__cover" /></div>
            <div className="search-page__book">
              <div className="search-page__title"><SkeletonLine width={["78%", "60%", "90%"][index % 3]} /></div>
              {!catalogueFiles && <span><SkeletonLine width="64%" /></span>}
              {!catalogueFiles && <span className="search-page__authors"><SkeletonLine width="48%" /></span>}
              {catalogueFiles && <span className="search-page__catalogue-author"><SkeletonLine width="8ch" /></span>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function SearchResult({ work, file, workOnly, catalogue, inBookmark, onOpen, onSearch, animationDelay }: {
  animationDelay?: string;
  work: Work;
  file?: CatalogueFileDetails;
  workOnly: boolean;
  catalogue: boolean;
  inBookmark: boolean;
  onOpen?: () => void;
  onSearch: (query: string) => void;
}) {
  const { associationId, publication, subtitle, extent, finished, hasProgress, page, total, cover } = bibliographicResultPresentation(work, file, workOnly, noCover);
  const authors = publication.authors;

  return (
    <li className={`search-page__result${catalogue ? " search-page__result--catalogue" : ""}`} style={animationDelay ? { animationDelay } : undefined}>
      <div className="search-page__cover-wrap">
        <PdfCover {...cover} className="search-page__cover" />
        {hasProgress && <ReadingCoverProgress page={page} total={total} />}
        {finished && <AppIcon className="search-page__finished" name="check-circle-filled" size={18} title="Finished" />}
      </div>
      <div className="search-page__book">
        <Link
          className="search-page__title"
          {...resultLink(work, associationId, inBookmark, onOpen)}
        >
          <span className="search-page__title-text">{publication.title}</span>
        </Link>
        {!catalogue && subtitle && <span>{subtitle}</span>}
        {!catalogue && !!authors?.length && (
          <span className="search-page__authors">
            <ContributorLinks names={authors} onSelect={onSearch} />
          </span>
        )}
        {!catalogue && extent && <span>{extent}</span>}
        {catalogue && authors[0] && <span className="search-page__catalogue-author"><button type="button" onClick={() => onSearch(authors[0])}>{authors[0]}</button></span>}
      </div>
    </li>
  );
}

// Both catalogue modes retain the same Work navigation and inspector intent.
function resultLink(work: Work, associationId: string | undefined, inBookmark: boolean, onOpen?: () => void) {
  return {
    to: "/work/" + encodeURIComponent(work.id) + (associationId ? `?association=${encodeURIComponent(associationId)}` : ""),
    replace: false,
    state: { openBookInfo: true, ...(work.personal ? {} : { work, ...(inBookmark ? { from: "search-drawer" } : {}) }) },
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onOpen?.();
    },
  };
}

function CatalogueText({ rows, label, pending, inBookmark, onOpen }: {
  rows: BibliographicResult[]; label: string; pending: boolean; inBookmark: boolean; onOpen?: () => void;
}) {
  return <>
    {pending && <SkeletonStatus label={`Loading ${label.toLowerCase()}`} />}
    <p className="search-page__catalogue-text" aria-label={label} aria-busy={pending}>
      {rows.map(({ work }, index) => {
        const { title, authors } = publicationPresentation(work, undefined, work.id);
        return <Fragment key={work.id}>
          {index > 0 && ", "}
          <Link className="search-page__catalogue-pair" {...resultLink(work, work.progress_association_id ?? undefined, inBookmark, onOpen)}>
            <span className="search-page__catalogue-text-title">{title}</span>
            {!!authors.length && <>{" "}<span className="search-page__catalogue-text-authors">{authors.join(", ")}</span></>}
          </Link>
        </Fragment>;
      })}
      {pending && !rows.length && <span aria-hidden="true"><SkeletonLine width="90%" /><SkeletonLine width="78%" /><SkeletonLine width="85%" /></span>}
    </p>
  </>;
}
