import { SkeletonBlock, SkeletonLine, SkeletonStatus } from "../ui/panel";
import { Fragment, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import type { Work, CatalogueFileDetails } from "../types";
import { AppIcon } from "../components/AppIcon";
import { updateWorkAction } from "../services/detailPageService";
import { applyGuestActivity, isGuestSession, readGuestActivity } from "../services/guestActivity";
import { ReadingProgressMeter } from "../components/ProgressBar";
import { PdfCover } from "../components/PdfCover";
import { readerFileSummary } from "../utils/filePresentation";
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

export function SearchResults({ works, label, inBookmark, onOpen, onSearch, onShelve, stagger = false, compact = false, view = "cover", pending = false, prioritizeProgress = false, sortByTitle = false, catalogueFiles = false }: {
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
  prioritizeProgress?: boolean;
  sortByTitle?: boolean;
  catalogueFiles?: boolean;
}) {
  const guestActivity = isGuestSession() ? readGuestActivity() : null;
  const displayWorks = guestActivity ? works.map((work) => applyGuestActivity(work, guestActivity)) : works;
  const orderedWorks = prioritizeProgress ? [...displayWorks].sort(compareShowcaseProgress) : sortByTitle ? [...displayWorks].sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id)) : displayWorks;
  const rows = orderedWorks.flatMap<{ work: Work; file?: CatalogueFileDetails }>(work => catalogueFiles
    ? (work.file_associations ?? []).filter(file => work.files?.[file.filename]).map(file => ({ work, file }))
    : [{ work, file: undefined }]);
  return (
    <>
      {pending && <SkeletonStatus label={`Loading ${label.toLowerCase()}`} />}
      <ul className={`search-page__list${stagger ? " library-browse__suggestions" : ""}${compact ? " search-page__list--compact" : ""}`} aria-label={label} aria-busy={pending}>
        {rows.map(({work, file}, index) => (
          <SearchResult
            key={JSON.stringify([work.id, file?.id])}
            work={work}
            file={file}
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
              {catalogueFiles && <span><SkeletonLine width="64%" /></span>}
              <span className="search-page__authors"><SkeletonLine width="48%" /></span>
              {view === "cover" && <span><SkeletonLine width="24%" /></span>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function SearchResult({ work, file, inBookmark, onOpen, onSearch, onShelve, view, animationDelay }: {
  animationDelay?: string;
  work: Work;
  file?: CatalogueFileDetails;
  view: ResultView;
  inBookmark: boolean;
  onOpen?: () => void;
  onSearch: (query: string) => void;
  onShelve: (workId: string, shelved: boolean) => void;
}) {
  const [shelfError, setShelfError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  // A file row and a Work row displaying a bookmark both navigate with
  // the same association identity as the progress shown on the row.
  const associationId = file?.id ?? work.progress_association_id ?? undefined;
  const bookmark = file ? work.file_progress?.[file.id] : undefined;
  const page = file ? bookmark?.current_page ?? 0 : associationId ? work.current_page ?? 0 : 0;
  const progressStart = file?.page_start ?? work.progress_page_range?.start ?? 1;
  const progressEnd = file ? Math.min(file.page_end ?? Infinity, bookmark?.page_count ?? file.page_end ?? 0) : work.progress_page_range?.end ?? (associationId ? 0 : work.page_count);
  const pages = file ? Math.max(0, progressEnd - progressStart + 1) : progressEnd >= progressStart && associationId ? progressEnd - progressStart + 1 : work.page_count;
  const displayFile = file ?? work.file_associations?.find(entry => entry.id === associationId);
  const volume = displayFile && work.volumes?.find(volume => volume.files.some(entry => entry.association_id === displayFile.id));
  const subtitle = displayFile && readerFileSummary(volume?.title ?? (displayFile.volume_index ? `Volume ${displayFile.volume_index}` : undefined), displayFile.edition, "In Catalogue");
  const shelved = Boolean(work.shelved);
  const finished = Boolean(work.read);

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
          <PdfCover source={displayFile?.cover_url || work.cover_img_url || undefined} fallback={displayFile ? (displayFile.cover_url ? work.cover_img_url || undefined : undefined) : work.personal ? undefined : noCover} className="search-page__cover" />
          {finished && <AppIcon className="search-page__finished" name="check-circle-filled" size={18} title="Finished" />}
        </div>
      )}
      <div className="search-page__book">
        <Link
          className="search-page__title"
          to={"/work/" + encodeURIComponent(work.id) + (associationId ? `?association=${encodeURIComponent(associationId)}` : "")}
          state={work.personal ? undefined : inBookmark ? { work, from: "search-drawer" } : { work }}
          onClick={followResult}
        >
          <span className="search-page__title-text">{work.title || work.id}</span>
        </Link>
        {subtitle && <span>{subtitle}</span>}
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
          !finished && progressEnd >= progressStart && page >= progressStart ? (
            <ReadingProgressMeter page={page - progressStart + 1} total={progressEnd - progressStart + 1} label="Reading progress" />
          ) : pages > 0 ? (
            <span>{pages} {pages === 1 ? "page" : "pages"}</span>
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
