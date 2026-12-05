import type { FileBibliography, Work, Quote, CatalogueFileDetails } from "../types";
import type { CatalogueFile } from "../services/personalCatalogue";

export function readerFileSummary(volume: string | null | undefined, edition: string | null | undefined, source: "In Catalogue" | "In Library") {
  return [volume, edition?.trim(), source].filter(Boolean).join(" · ");
}

export function matchesFileBibliography(file: Pick<FileBibliography, "title" | "authors" | "translators" | "editors">, query: string) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const metadata = [file.title, ...(file.authors ?? []), ...(file.translators ?? []), ...(file.editors ?? [])].join(" ").toLocaleLowerCase();
  return terms.length > 0 && terms.every(term => metadata.includes(term));
}

// A logical match owns one Work result, regardless of how many publications
// have explicit titles. Only publication-specific matches expand into files.
export function matchesWorkBibliography(work: Pick<FileBibliography, "title" | "authors" | "translators" | "editors"> & { id: string; tags: readonly string[] }, query: string) {
  const term = query.trim().toLocaleLowerCase();
  return Boolean(term) && (matchesFileBibliography(work, term) || work.id.toLocaleLowerCase().includes(term) ||
    work.tags.some(tag => tag.toLocaleLowerCase().includes(term) || tag.toLocaleLowerCase().replace(/^genre:/, "").replaceAll("-", " ").includes(term)));
}

type Publication = FileBibliography & {
  id?: string;
  associationId?: string;
  volume_index?: number | null;
  volumeIndex?: number | null;
};

type PublicationWork = Omit<FileBibliography, "introduction"> & { introduction?: string | null; volumes?: Work["volumes"] };

function publicationVolumeLabel(work: Pick<PublicationWork, "volumes">, file?: Publication | null) {
  const associationId = file?.id ?? file?.associationId;
  const volumeIndex = file?.volume_index ?? file?.volumeIndex;
  const volume = file ? work.volumes?.find(entry => entry.files.some(member => member.association_id === associationId))
    ?? work.volumes?.find(entry => volumeIndex != null && entry.position === volumeIndex) : undefined;
  const position = volume?.position ?? volumeIndex;
  return volume?.title?.trim() || (position != null && position > 0 ? `Volume ${position}` : undefined);
}

function distinctPublicationLabels(...labels: (string | undefined)[]) {
  const seen = new Set<string>();
  return labels.filter(label => {
    if (!label || seen.has(label.toLocaleLowerCase())) return false;
    seen.add(label.toLocaleLowerCase());
    return true;
  }).join(" · ");
}

// Unlike the reader's Work-fallback title, the Files inventory describes each
// association in its own right. Preserve explicit file title absence and keep
// volume membership exclusive even when the volume also has an edition label.
export function readerFileBibliography(work: Pick<PublicationWork, "volumes">, file: CatalogueFileDetails | CatalogueFile, filename: string, knownEnd?: number | null) {
  const personal = "associationId" in file;
  const title = file.title?.trim() || undefined;
  const edition = (personal ? file.editionLabel : file.edition)?.trim() || undefined;
  const volume = publicationVolumeLabel(work, file);
  const start = personal ? file.pageRange.start : file.page_start;
  const declaredEnd = personal ? file.pageRange.end : file.page_end;
  const end = declaredEnd ?? knownEnd;
  const count = Number.isSafeInteger(start) && start > 0 && end != null && Number.isSafeInteger(end) && end >= start ? end - start + 1 : undefined;
  const group: "Volumes" | "Editions" | "Files" = volume ? "Volumes" : edition ? "Editions" : "Files";
  return {
    group,
    title: title || distinctPublicationLabels(edition, volume) || filename,
    detail: title ? edition || volume : count === undefined ? undefined : `${count} ${count === 1 ? "page" : "pages"}`,
    gridDetail: distinctPublicationLabels(title, edition, volume) || filename,
    coverPage: (personal ? file.coverPdfPage : file.cover_pdf_page) ?? undefined,
  };
}

export function publicationPresentation(work: PublicationWork, file?: Publication | null, fallback = "Untitled") {
  const workTitle = work.title?.trim();
  const title = file?.title?.trim() || workTitle || fallback;
  const volumeLabel = publicationVolumeLabel(work, file);
  const seen = new Set([title.toLocaleLowerCase()]);
  const subtitle = [workTitle, volumeLabel].filter(value => {
    if (!value || seen.has(value.toLocaleLowerCase())) return false;
    seen.add(value.toLocaleLowerCase());
    return true;
  }).join(" · ");
  return {
    title, subtitle,
    authors: file?.authors?.length ? file.authors : work.authors ?? [],
    translators: file?.translators?.length ? file.translators : work.translators ?? [],
    editors: file?.editors?.length ? file.editors : work.editors ?? [],
    introduction: file?.introduction?.trim() || work.introduction,
  };
}

// A quote's source is independent of the currently selected reader file.
// Only an exact association (or a unique filename + page range) is authoritative.
export function quotePublicationLabel(work: PublicationWork, quote: Quote, hosted: CatalogueFileDetails[], local: CatalogueFile[]) {
  const page = quote.page_number;
  if (!page) return undefined;
  const privateFile = quote.source_association_id ? local.find(file => file.associationId === quote.source_association_id &&
    file.pageRange.start <= page && (file.pageRange.end === null || file.pageRange.end >= page)) : undefined;
  const hostedMatches = !quote.source_association_id && quote.source_pdf ? hosted.filter(file => file.filename === quote.source_pdf &&
    file.page_start <= page && (file.page_end === null || file.page_end >= page)) : [];
  const hostedFile = hostedMatches.length === 1 ? hostedMatches[0] : undefined;
  const file = privateFile ?? hostedFile;
  if (!file) return undefined;
  const publication = publicationPresentation(work, file);
  // The surrounding quote list already establishes the Work. Label a source
  // only when the publication or its edition actually distinguishes it.
  const edition = privateFile?.editionLabel ?? hostedFile?.edition;
  if (!publication.subtitle && !edition && publication.title === work.title?.trim()) return undefined;
  return [publication.title, publication.subtitle, edition?.trim()].filter(Boolean).join(" · ");
}

// Count bibliographic groups, not physical PDFs. Repeated labels across
// multiple volumes are one edition; unlabeled files do not invent editions.
export function publicationCounts(work: Pick<Work, "volumes" | "file_associations" | "publication_counts">, local: readonly CatalogueFile[] = []) {
  if (work.publication_counts) return work.publication_counts;
  const volumes = new Set((work.volumes ?? []).map(volume => volume.position));
  const editions = new Set<string>();
  function add(volume: number | null | undefined, edition: string | null | undefined) {
    if (volume != null && volume > 0) volumes.add(volume);
    const label = edition?.trim().toLocaleLowerCase();
    if (label) editions.add(label);
  }
  for (const file of work.file_associations ?? []) add(file.volume_index, file.edition);
  for (const file of local) add(file.volumeIndex, file.editionLabel);
  return { volumes: volumes.size, editions: editions.size };
}
