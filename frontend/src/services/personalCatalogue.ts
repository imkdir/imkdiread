import { request, type RequestOptions } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

export interface WorkMetadata {
  title: string;
  authors: string[];
  tags: string[];
  description: string;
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
  provenance: "gemini-reviewed" | "manual";
  files: CatalogueFile[];
}

export interface MetadataSuggestion {
  work: WorkMetadata;
  edition: EditionMetadata;
}

export async function personalAPI<T>(path: string, options?: RequestOptions): Promise<T> {
  const response = await request(path, options);
  const data = await readJsonSafe<T>(response);
  if (!response.ok || data === null) {
    throw new Error(getApiErrorMessage(data, "Couldn’t complete this request."));
  }
  return data;
}

export function findCatalogueWork(works: CatalogueWork[], file: { sourceId: string; path: string }) {
  return works.find((work) => work.files.some((entry) => entry.sourceId === file.sourceId && entry.path === file.path));
}

export const emptyEdition: EditionMetadata = { publisher: "", year: "", language: "", isbn: "" };
