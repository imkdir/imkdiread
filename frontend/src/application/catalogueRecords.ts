import type { BookReference, MetadataProvider, WorkMetadata, EditionMetadata, LibraryMembershipIdentity, CatalogueFile, PdfCoverPage, FileBibliography, HostedAssociationFields, PublicationVolume } from "../domain/catalogue";
import type { PersonalWorkActivity } from "../domain/readingHistory";

// Account catalogue and hosted API read records. These carry revisions and
// resource projections in addition to authored domain metadata.
export interface CatalogueFileDetails extends FileBibliography, HostedAssociationFields {
  association_version?: string;
  volume_index: number | null;
  part_index?: number | null;
  edition: string | null;
  page_one_marked?: number | null;
  cover_revision: string | null;
  cover_url: string | null;
  cover_pdf_page: number | null;
}

export interface CatalogueWork extends WorkMetadata, LibraryMembershipIdentity {
  hasLegacyRecords?: boolean;
  hostedFiles?: CatalogueFileDetails[];
  volumes?: PublicationVolume[];
  hostedFileUrls?: Record<string, string>;
  activity?: PersonalWorkActivity;
  revision: number;
  provenance: "discovered" | "gemini-pending" | "gemini-reviewed" | "manual";
  files: CatalogueFile[];
  coverPdfPage?: PdfCoverPage;
}

export interface MetadataCandidate {
  reference: BookReference;
  work: WorkMetadata;
  authorRefs?: { name: string; openLibraryId?: string }[];
  edition?: EditionMetadata;
  coverUrl: string;
  coverUrls?: string[];
  label?: string;
}

export interface MetadataLookup {
  matches: MetadataCandidate[];
  unavailable: MetadataProvider[];
  googleConfigured: boolean;
}
