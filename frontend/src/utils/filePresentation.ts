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

type Publication = FileBibliography & {
  id?: string;
  associationId?: string;
  volume_index?: number | null;
  volumeIndex?: number | null;
};

type PublicationWork = Omit<FileBibliography, "introduction"> & { introduction?: string | null; volumes?: Work["volumes"] };

export function publicationPresentation(work: PublicationWork, file?: Publication | null, fallback = "Untitled") {
  const workTitle = work.title?.trim();
  const title = file?.title?.trim() || workTitle || fallback;
  const associationId = file?.id ?? file?.associationId;
  const volumeIndex = file?.volume_index ?? file?.volumeIndex;
  const volume = file ? work.volumes?.find(entry => entry.files.some(member => member.association_id === associationId))
    ?? work.volumes?.find(entry => volumeIndex != null && entry.position === volumeIndex) : undefined;
  const volumeLabel = volume?.title?.trim() || (volumeIndex != null ? `Volume ${volumeIndex}` : undefined);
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
