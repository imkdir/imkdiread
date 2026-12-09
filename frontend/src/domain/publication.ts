import { readingRangeLength, hostedReadingRange } from "../../../shared/readingRange.mjs";
import type { FileBibliography, PublicationVolume, PublicationCounts, HostedAssociationFields, LibraryAssociationFields, CatalogueFile } from "./catalogue";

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

export type Publication = FileBibliography & {
  id?: string;
  associationId?: string;
  volume_index?: number | null;
  volumeIndex?: number | null;
  part_index?: number | null;
  partIndex?: number | null;
};

export type PublicationWork = Omit<FileBibliography, "introduction"> & { introduction?: string | null; volumes?: PublicationVolume[] };

export function parsePublicationIndex(value: string): number | null {
  const index = Number(value);
  if (!Number.isSafeInteger(index) || index < 0) throw new Error("Enter a non-negative whole number for Volume and Part.");
  return index || null;
}

export function publicationPositionLabel(volume?: number | null, part?: number | null) {
  return [volume && volume > 0 ? `Vol. ${volume}` : undefined, part && part > 0 ? `Pt. ${part}` : undefined].filter(Boolean).join(" ") || undefined;
}

export function publicationPosition(work: Pick<PublicationWork, "volumes">, file?: Publication | null) {
  const associationId = file?.id ?? file?.associationId;
  const volume = file?.volume_index ?? file?.volumeIndex ?? (associationId ? work.volumes?.find(entry => entry.files.some(member => member.association_id === associationId))?.position : undefined);
  const part = file?.part_index ?? file?.partIndex;
  return { volume, part, label: publicationPositionLabel(volume, part) };
}

// Count bibliographic groups, not physical PDFs. Repeated labels across
// multiple volumes are one edition; any unlabeled/unvolumed file invalidates
// the grouped extent, so the caller can fall back to the association count.
export function publicationCounts(work: { volumes?: PublicationVolume[]; file_associations?: readonly (Publication & HostedAssociationFields & { edition: string | null })[]; publication_counts?: PublicationCounts }, local: readonly CatalogueFile[] = []) {
  if (work.publication_counts) return work.publication_counts;
  const volumes = new Set<number>();
  const editions = new Set<string>();
  let files = 0;
  let allGrouped = true;
  function add(volume: number | null | undefined, edition: string | null | undefined) {
    files += 1;
    const hasVolume = volume != null && volume > 0;
    if (hasVolume) volumes.add(volume);
    const label = edition?.trim().toLocaleLowerCase();
    if (label) editions.add(label);
    if (!hasVolume && !label) allGrouped = false;
  }
  for (const file of work.file_associations ?? []) add(publicationPosition(work, file).volume, file.edition);
  for (const file of local) add(publicationPosition(work, file).volume, file.editionLabel);
  return { volumes: volumes.size, editions: editions.size, files, allGrouped };
}

// A single publication has an authoritative extent in its current association.
// Never confuse a physical end index with a count, or promote one of several
// editions to the Work's aggregate extent. Zero means the range is unbounded.
export function singlePublicationPageCount(hosted: readonly HostedAssociationFields[] = [], local: readonly LibraryAssociationFields[] = []): number | undefined {
  if (hosted.length + local.length !== 1) return undefined;
  return readingRangeLength(hosted.length ? hostedReadingRange(hosted[0]) : local[0].pageRange) ?? 0;
}
