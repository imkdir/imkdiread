import { publicationCounts, singlePublicationPageCount } from "../utils/filePresentation";
import type { Work, CatalogueFileDetails, FileBibliography } from "../types";
import { requestBody, type RequestOptions } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

export type MetadataProvider = "open-library" | "google-books" | "catalogue";

export interface BookReference {
  provider: MetadataProvider;
  id: string;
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

export interface LibraryPdf {
  fileId: string;
  sourceId: string;
  path: string;
}

export interface CatalogueFile extends LibraryPdf, FileBibliography {
  associationId: string;
  edition: EditionMetadata;
  editionLabel?: string | null;
  volumeIndex?: number | null;
  partIndex?: number | null;
  coverUrl?: string;
  coverPdfPage?: number;
  pageRange: { start: number; end: number | null };
  pageOneMarked?: number | null;
}

export interface CatalogueWork extends WorkMetadata {
  id: string;
  catalogueWorkId?: string;
  hasLegacyRecords?: boolean;
  hostedFiles?: CatalogueFileDetails[];
  volumes?: Work["volumes"];
  hostedFileUrls?: Record<string, string>;
  activity?: PersonalWorkActivity;
  revision: number;
  provenance: "discovered" | "gemini-pending" | "gemini-reviewed" | "manual";
  files: CatalogueFile[];
  coverPdfPage?: PdfCoverPage;
}

export type LogicalFileAssociation = { source: CatalogueWork; file: CatalogueFile };

const logicalAssociationCache = new WeakMap<CatalogueWork[], ReadonlyMap<string, readonly LogicalFileAssociation[]>>();

export function logicalFileAssociations(works: CatalogueWork[]): ReadonlyMap<string, readonly LogicalFileAssociation[]> {
  const cached = logicalAssociationCache.get(works);
  if (cached) return cached;
  const index = new Map<string, LogicalFileAssociation[]>();
  for (const source of works) if (source.catalogueWorkId) for (const file of source.files) {
    const entries = index.get(file.fileId) ?? [];
    entries.push({ source, file });
    index.set(file.fileId, entries);
  }
  logicalAssociationCache.set(works, index);
  return index;
}

export type PdfCoverPage = Pick<CatalogueFile, "sourceId" | "path"> & { page: number };

export function pdfTitleFromPath(path: string) {
  return (path.split("/").at(-1) ?? "").normalize("NFC").replace(/\.pdf$/i, "")
    .replace(/[_\s]+/g, " ").trim();
}

export class PersonalAPIError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.name = "PersonalAPIError"; this.status = status; }
}

export async function personalAPI<T>(path: string, options?: RequestOptions): Promise<T> {
  return requestBody(path, options ?? {}, async (response) => {
    const data = await readJsonSafe<T>(response);
    if (!response.ok || data === null) {
      throw new PersonalAPIError(getApiErrorMessage(data, "Couldn’t complete this request."), response.status);
    }
    return data;
  });
}

export function containsPdfPage(file: CatalogueFile, page: number, pdfLength?: number) {
  return Number.isSafeInteger(page) && page >= file.pageRange.start &&
    (file.pageRange.end === null || page <= file.pageRange.end) &&
    (pdfLength === undefined || page <= pdfLength);
}

export const personalWorkPrefix = "personal-";
export const isPersonalWorkId = (id?: string | null) =>
  typeof id === "string" && /^personal-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

export type PersonalWorkActivity = Pick<Work, "read" | "liked" | "shelved" | "rating">;
export type PersonalWorkProgress = { associationId: string; page: number; savedAt: string; pageRange: CatalogueFile["pageRange"] };

export function catalogueSearchWork(work: CatalogueWork, activity?: PersonalWorkActivity, progress?: PersonalWorkProgress, selectedFile?: CatalogueFile): Work {
  return { id: personalWorkPrefix + work.id, title: work.title, authors: work.authors, translators: work.translators, editors: work.editors, volumes: work.volumes, publication_counts: publicationCounts({ volumes: work.volumes, file_associations: work.hostedFiles }, work.files), publication_page_count: singlePublicationPageCount(work.hostedFiles, work.files), display_file: selectedFile ?? work.files.find(file => file.associationId === progress?.associationId), tags: work.tags,
    introduction: work.description, cover_img_url: work.coverUrl || "", page_one: work.pageOne ?? 1, publication_year: work.publicationYear, page_count: 0,
    current_page: progress?.page, progress_association_id: progress?.associationId, progress_saved_at: progress?.savedAt, progress_page_range: progress?.pageRange,
    personal: true, logical_work_id: work.catalogueWorkId, ...(work.catalogueWorkId ? work.activity : activity) };
}
