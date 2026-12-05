import { SkeletonBlock, SkeletonLine, SkeletonStatus } from "../ui/panel";
import { Fragment, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import type { Work, CatalogueFileDetails } from "../types";
import { AppIcon } from "../components/AppIcon";
import { applyGuestActivity, isGuestSession, readGuestActivity } from "../services/guestActivity";
import { ReadingCoverProgress } from "../components/ReadingProgress";
import { PdfCover } from "../components/PdfCover";
import { matchesFileBibliography, matchesWorkBibliography, publicationPresentation, publicationCounts } from "../utils/filePresentation";
import noCover from "../assets/imgs/no_cover.png";

type ResultView = "list" | "cover";

function progressTime(value?: string | null) {
  if (!value) return 0;
  // SQLite timestamps have no explicit zone; they are written in UTC.
  const normalized = /^\d{4}-\d{2}-\d{2} \d/.test(value) ? value.replace(" ", "T") + "Z" : value;
  return Date.parse(normalized) || 0;
}

function compareShowcaseProgress(left: Work, right: Work) {
  const leftProgress = Number((left.current_page ?? 0) > 0);
  const rightProgress = Number((right.current_page ?? 0) > 0);
  return rightProgress - leftProgress || (leftProgress && rightProgress
    ? progressTime(right.progress_saved_at) - progressTime(left.progress_saved_at) || (left.title || left.id).localeCompare(right.title || right.id)
    : 0);
}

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
  const orderedWorks = prioritizeProgress ? [...displayWorks].sort(compareShowcaseProgress) : sortByTitle ? [...displayWorks].sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id)) : displayWorks;
  const rows = orderedWorks.flatMap<{work: Work; file?: CatalogueFileDetails; workOnly: boolean}>(work => {
    const accessible = (work.file_associations ?? []).filter(file => work.files?.[file.filename]);
    if (catalogueFiles) return [{ work, workOnly: true }];
    if (searchQuery !== undefined) {
      if (!searchQuery.trim() || matchesWorkBibliography(work, searchQuery)) return [{ work, workOnly: true }];
      if (work.personal) return [{ work, workOnly: !work.display_file || !matchesFileBibliography(work.display_file, searchQuery) }];
      const matching = accessible.filter(file => matchesFileBibliography(file, searchQuery));
      return matching.length ? matching.map(file => ({ work, file, workOnly: false })) : [{ work, workOnly: true }];
    }
    const file = work.personal ? undefined : accessible.find(file => file.id === work.progress_association_id) ?? (accessible.length === 1 ? accessible[0] : undefined);
    return [{ work, file, workOnly: false }];
  });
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
  // A file row and a Work row displaying a bookmark both navigate with
  // the same association identity as the progress shown on the row.
  const associationId = workOnly ? work.progress_association_id ?? undefined : file?.id ?? work.display_file?.associationId ?? work.progress_association_id ?? undefined;
  const bookmark = file ? work.file_progress?.[file.id] ?? (file.id === work.progress_association_id && work.current_page ? { current_page: work.current_page, page_count: work.progress_page_range?.end ?? 0 } : undefined) : undefined;
  const page = file ? bookmark?.current_page ?? 0 : associationId && associationId === work.progress_association_id ? work.current_page ?? 0 : 0;
  const progressStart = file?.page_start ?? work.progress_page_range?.start ?? work.display_file?.pageRange?.start ?? 1;
  const progressEnd = file ? Math.min(file.page_end ?? Infinity, bookmark?.page_count ?? file.page_end ?? 0) : work.progress_page_range?.end ?? work.display_file?.pageRange?.end ?? (associationId ? 0 : work.page_count);
  const pages = file ? Math.max(0, progressEnd - progressStart + 1) : progressEnd >= progressStart && associationId ? progressEnd - progressStart + 1 : work.page_count;
  const displayFile = file ?? work.file_associations?.find(entry => entry.id === associationId);
  const bibliography = workOnly ? undefined : displayFile ?? work.display_file;
  const fileResult = !workOnly && Boolean(bibliography);
  const publication = publicationPresentation(work, bibliography, work.id);
  const authors = publication.authors;
  const representativeCover = workOnly ? work.file_associations?.find(entry => work.files?.[entry.filename] && entry.cover_url)?.cover_url ?? work.display_file?.coverUrl : undefined;
  const hasProgress = !work.read && Number.isSafeInteger(progressEnd) && progressEnd >= progressStart && Number.isSafeInteger(page) && page >= progressStart && page <= progressEnd;
  const subtitle = workOnly ? "" : [publication.subtitle, displayFile ? displayFile.edition : work.display_file?.editionLabel].filter(Boolean).join(" · ");
  const finished = Boolean(work.read);
  const showCover = view === "cover" || hasProgress;
  const { volumes, editions } = publicationCounts(work);
  const singleFile = work.file_associations?.length === 1 ? work.file_associations[0] : undefined;
  const filePages = displayFile?.page_end != null ? displayFile.page_end - displayFile.page_start + 1 : work.display_file?.pageRange?.end != null ? work.display_file.pageRange.end - work.display_file.pageRange.start + 1 : singleFile?.page_end != null ? singleFile.page_end - singleFile.page_start + 1 : 0;
  const workPages = work.page_count > 0 ? work.page_count : singleFile || work.personal ? filePages || pages : 0;
  const extent = fileResult ? "" : [volumes > 0 ? `${volumes} ${volumes === 1 ? "volume" : "volumes"}` : "", editions > 0 ? `${editions} ${editions === 1 ? "edition" : "editions"}` : ""].filter(Boolean).join(" · ") || (workPages > 0 ? `${workPages} ${workPages === 1 ? "page" : "pages"}` : "");

  function followResult(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      onOpen?.();
    }
  }

  return (
    <li className={`search-page__result${catalogue ? " search-page__result--catalogue" : ""}${view === "list" ? " search-page__result--list" : ""}`} style={animationDelay ? { animationDelay } : undefined}>
      {showCover && (
        <div className="search-page__cover-wrap">
          <PdfCover source={((!workOnly || hasProgress) && (displayFile ? displayFile.cover_url : work.display_file?.coverUrl)) || work.cover_img_url || representativeCover || undefined} fallback={(!workOnly || hasProgress) && (displayFile ? displayFile.cover_url : work.display_file?.coverUrl) ? work.cover_img_url || undefined : representativeCover || (work.personal ? undefined : noCover)} className="search-page__cover" />
          {hasProgress && <ReadingCoverProgress page={page - progressStart + 1} total={progressEnd - progressStart + 1} />}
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
            {authors.map((author, index) => (
              <Fragment key={author}>
                {index > 0 && ", "}
                <button type="button" onClick={() => onSearch(author)}>{author}</button>
              </Fragment>
            ))}
          </span>
        )}
        {extent && <span>{extent}</span>}
      </div>
      {catalogue && authors[0] && <span className="search-page__catalogue-author"><button type="button" onClick={() => onSearch(authors[0])}>{authors[0]}</button></span>}
    </li>
  );
}
