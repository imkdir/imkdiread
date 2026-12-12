import type { ReadingRange } from "../../../shared/readingRange.mjs";

// These are identities and authored metadata, not resource availability or
// account activity. Hosted responses currently omit their physical file ID.
export interface LibraryMembershipIdentity {
  id: string;
  catalogueWorkId?: string;
}
export interface LibraryPdf {
  fileId: string;
  sourceId: string;
  path: string;
}
export interface FileBibliography {
  title?: string;
  authors?: string[];
  translators?: string[];
  editors?: string[];
  introduction?: string;
  publisher?: string;
}
export interface HostedAssociationFields {
  id: string;
  filename: string;
  page_start: number;
  page_end: number | null;
}
export interface LibraryAssociationFields extends LibraryPdf {
  associationId: string;
  pageRange: ReadingRange;
}

export type MetadataProvider = "open-library" | "google-books" | "catalogue";

export interface BookReference {
  provider: MetadataProvider;
  id: string;
}

export interface WorkMetadata {
  title: string;
  authors: string[];
  translators?: string[];
  editors?: string[];
  authorIds?: number[];
  authorAvatars?: Record<string, string>;
  authorBios?: Record<string, string>;
  authorQuotes?: Record<string, { text: string; source: string }>;
  tags: string[];
  description: string;
  publicationYear?: number | null;
  pageOne?: number;
  pageCount?: number;
  reference?: BookReference;
  coverUrl?: string;
}

export interface EditionMetadata {
  publisher: string;
  year: string;
  language: string;
  isbn: string;
}

export interface CatalogueFile extends LibraryAssociationFields, FileBibliography {
  edition: EditionMetadata;
  editionLabel?: string | null;
  volumeIndex?: number | null;
  partIndex?: number | null;
  coverUrl?: string;
  coverPdfPage?: number;
  pageOneMarked?: number | null;
}

export type PdfCoverPage = Pick<CatalogueFile, "sourceId" | "path"> & { page: number };

export function pdfTitleFromPath(path: string) {
  return (path.split("/").at(-1) ?? "").normalize("NFC").replace(/\.pdf$/i, "")
    .replace(/[_\s]+/g, " ").trim();
}

export interface PublicationVolume {
  id: string;
  position: number;
  title: string;
  files: { association_id: string; filename: string; page_range: ReadingRange }[];
}
export interface PublicationCounts {
  volumes: number;
  editions: number;
  files: number;
  allGrouped: boolean;
}
