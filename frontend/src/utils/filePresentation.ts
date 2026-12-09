import { quotePageReference, hostedQuoteAssociation } from "../../../shared/knowledgeIdentity.mjs";
import { readingRangeLength, hostedReadingRange, containsReadingPage } from "../../../shared/readingRange.mjs";
import type { Quote } from "../types";
import type { CatalogueFile } from "../domain/catalogue";
import type { CatalogueFileDetails } from "../application/catalogueRecords";
import { publicationPosition, type PublicationWork, type Publication } from "../domain/publication";

export function readerFileSummary(volume: string | null | undefined, edition: string | null | undefined) {
  return [volume, edition?.trim()].filter(Boolean).join(" · ");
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
// association in its own right. Carry the edition independently so the
// Files panel can group complete editions without losing structural position.
export function readerFileBibliography(work: Pick<PublicationWork, "volumes">, file: CatalogueFileDetails | CatalogueFile, filename: string) {
  const personal = "associationId" in file;
  const title = file.title?.trim() || undefined;
  const edition = (personal ? file.editionLabel : file.edition)?.trim() || undefined;
  const { volume, part, label: position } = publicationPosition(work, file);
  const count = readingRangeLength(personal ? file.pageRange : hostedReadingRange(file));
  const group: "Volumes" | "Parts" | "Editions" | "Files" = volume ? "Volumes" : part ? "Parts" : edition ? "Editions" : "Files";
  return {
    group, edition, volumeIndex: volume ?? undefined, partIndex: part ?? undefined,
    title: position || title || edition || filename,
    detail: position ? title : title ? edition : count === undefined ? undefined : `${count} ${count === 1 ? "page" : "pages"}`,
    gridDetail: position ? [position, title].filter(Boolean).join("\n") : distinctPublicationLabels(title, edition) || filename,
    coverPage: (personal ? file.coverPdfPage : file.cover_pdf_page) ?? undefined,
  };
}

export function publicationPresentation(work: PublicationWork, file?: Publication | null, fallback = "Untitled") {
  const workTitle = work.title?.trim();
  const title = file?.title?.trim() || workTitle || fallback;
  const volumeLabel = publicationPosition(work, file).label;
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
  const { pageNumber: page, sourceAssociationId, sourcePdf } = quotePageReference(quote);
  if (!page) return undefined;
  const privateFile = sourceAssociationId ? local.find(file => file.associationId === sourceAssociationId &&
    containsReadingPage(file.pageRange, page)) : undefined;
  const hostedFile = !sourceAssociationId ? hostedQuoteAssociation(hosted, sourcePdf, page) : undefined;
  const file = privateFile ?? hostedFile;
  if (!file) return undefined;
  const publication = publicationPresentation(work, file);
  // The surrounding quote list already establishes the Work. Label a source
  // only when the publication or its edition actually distinguishes it.
  const edition = privateFile?.editionLabel ?? hostedFile?.edition;
  if (!publication.subtitle && !edition && publication.title === work.title?.trim()) return undefined;
  return [publication.title, publication.subtitle, edition?.trim()].filter(Boolean).join(" · ");
}

// Callers decide which association is authoritative; this helper only orders
// its artwork and the Work's artwork. A representative cover is not file identity.
export function publicationCoverSources(fileCover?: string | null, workCover?: string | null, representativeCover?: string | null, genericFallback?: string) {
  return {
    source: fileCover || workCover || representativeCover || undefined,
    fallback: fileCover ? workCover || undefined : representativeCover || genericFallback || undefined,
  };
}
