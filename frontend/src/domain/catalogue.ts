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
