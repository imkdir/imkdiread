import type { Work } from "../types";
import { requestBody, type RequestOptions } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

export const metadataProviderNames = {
  "open-library": "Open Library",
  "google-books": "Google Books",
} as const;
export type MetadataProvider = keyof typeof metadataProviderNames;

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
  authorIds?: number[];
  authorAvatars?: Record<string, string>;
  authorBios?: Record<string, string>;
  authorQuotes?: Record<string, { text: string; source: string }>;
  tags: string[];
  description: string;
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

export interface CatalogueFile {
  sourceId: string;
  path: string;
  edition: EditionMetadata;
}

export interface CatalogueWork extends WorkMetadata {
  id: string;
  revision: number;
  provenance: "discovered" | "gemini-pending" | "gemini-reviewed" | "manual";
  files: CatalogueFile[];
  coverPdfPage?: PdfCoverPage;
}

export type PdfCoverPage = Pick<CatalogueFile, "sourceId" | "path"> & { page: number };

export function pdfTitleFromPath(path: string) {
  return (path.split("/").at(-1) ?? "").normalize("NFC").replace(/\.pdf$/i, "")
    .replace(/[_\s]+/g, " ").trim();
}

export async function personalAPI<T>(path: string, options?: RequestOptions): Promise<T> {
  return requestBody(path, options ?? {}, async (response) => {
    const data = await readJsonSafe<T>(response);
    if (!response.ok || data === null) {
      throw new Error(getApiErrorMessage(data, "Couldn’t complete this request."));
    }
    return data;
  });
}

export function findCatalogueWork(works: CatalogueWork[], file: { sourceId: string; path: string }) {
  return works.find((work) => work.files.some((entry) => entry.sourceId === file.sourceId && entry.path === file.path));
}

export const emptyEdition: EditionMetadata = { publisher: "", year: "", language: "", isbn: "" };

export const personalWorkPrefix = "personal-";
export const isPersonalWorkId = (id?: string | null) =>
  typeof id === "string" && /^personal-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

export function needsCatalogueReview(work: CatalogueWork) {
  return work.provenance === "discovered" || work.provenance === "gemini-pending";
}

export type PersonalWorkActivity = Pick<Work, "read" | "liked" | "shelved" | "rating">;

export function catalogueSearchWork(work: CatalogueWork, activity?: PersonalWorkActivity): Work {
  return { id: personalWorkPrefix + work.id, title: work.title, authors: work.authors, tags: work.tags,
    introduction: work.description, cover_img_url: work.coverUrl || "", page_count: work.pageCount ?? 0, personal: true, ...activity };
}
