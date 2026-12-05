import type { Work, CatalogueFileDetails } from "../types";
import { matchesFileBibliography, matchesWorkBibliography, publicationPresentation, publicationCounts, publicationCoverSources } from "./filePresentation";

export type BibliographicResult = { work: Work; file?: CatalogueFileDetails; workOnly: boolean };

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

// Result membership and association identity are independent of the row layout.
export function bibliographicResults(works: Work[], { prioritizeProgress, sortByTitle, catalogueFiles, searchQuery }: {
  prioritizeProgress: boolean; sortByTitle: boolean; catalogueFiles: boolean; searchQuery?: string;
}): BibliographicResult[] {
  const orderedWorks = prioritizeProgress ? [...works].sort(compareShowcaseProgress) : sortByTitle ? [...works].sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id)) : works;
  return orderedWorks.flatMap<BibliographicResult>(work => {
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
 }

export function bibliographicResultPresentation(work: Work, file: CatalogueFileDetails | undefined, workOnly: boolean, catalogueFallback?: string) {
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
  const representativeCover = workOnly ? work.file_associations?.find(entry => work.files?.[entry.filename] && entry.cover_url)?.cover_url ?? work.display_file?.coverUrl : undefined;
  const hasProgress = !work.read && Number.isSafeInteger(progressEnd) && progressEnd >= progressStart && Number.isSafeInteger(page) && page >= progressStart && page <= progressEnd;
  const subtitle = workOnly ? "" : [publication.subtitle, displayFile ? displayFile.edition : work.display_file?.editionLabel].filter(Boolean).join(" · ");
  const finished = Boolean(work.read);
  const { volumes, editions } = publicationCounts(work);
  const singleFile = work.file_associations?.length === 1 ? work.file_associations[0] : undefined;
  const filePages = displayFile?.page_end != null ? displayFile.page_end - displayFile.page_start + 1 : work.display_file?.pageRange?.end != null ? work.display_file.pageRange.end - work.display_file.pageRange.start + 1 : singleFile?.page_end != null ? singleFile.page_end - singleFile.page_start + 1 : 0;
  const workPages = work.page_count > 0 ? work.page_count : singleFile || work.personal ? filePages || pages : 0;
  const extent = fileResult ? "" : [volumes > 0 ? `${volumes} ${volumes === 1 ? "volume" : "volumes"}` : "", editions > 0 ? `${editions} ${editions === 1 ? "edition" : "editions"}` : ""].filter(Boolean).join(" · ") || (workPages > 0 ? `${workPages} ${workPages === 1 ? "page" : "pages"}` : "");

  const fileCover = (!workOnly || hasProgress) ? (displayFile ? displayFile.cover_url : work.display_file?.coverUrl) : undefined;
  const cover = publicationCoverSources(fileCover, work.cover_img_url, representativeCover || undefined, work.personal ? undefined : catalogueFallback);
  return { associationId, publication, subtitle, extent, finished, hasProgress, page: page - progressStart + 1, total: progressEnd - progressStart + 1, cover };
}
