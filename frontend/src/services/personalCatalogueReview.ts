import type { CatalogueWork } from "../application/catalogueRecords";
import type { SavedState } from "../application/mutationCheckpoints";
import { MutationRejectedError } from "../application/mutationLifecycle";
import type { CatalogueFile, FileBibliography } from "../domain/catalogue";
import { matchesSavedCover, workInfoWrite } from "./workInfoRequests";
import { requestBody, type RequestOptions } from "../utils/APIClient";
import { readJsonSafe } from "../utils/apiResponse";
import { acknowledgedCatalogueWork, personalAPI } from "./personalCatalogue";

export async function readPersonalCatalogueForReview() {
  const { works } = await personalAPI<{ works: CatalogueWork[] }>("/api/personal-catalogue", { cache: "no-store" });
  if (!Array.isArray(works)) throw new Error("Saved Library catalogue is incomplete.");
  return works;
}

export async function readPersonalWorkForReview(id: string): Promise<CatalogueWork | undefined> {
  return requestBody(`/api/personal-catalogue/works/${encodeURIComponent(id)}`, { cache: "no-store" }, async response => {
    const data = await readJsonSafe<{ catalogueWork: CatalogueWork; error?: string }>(response);
    if (response.status === 404 && data?.error === "Library Work not found.") return undefined;
    if (!response.ok || !data) throw new Error("Couldn’t read the saved Library Work.");
    return acknowledgedCatalogueWork(data, id);
  });
}

export async function readPersonalWorkReview(id: string, revision: number, matches: (work: CatalogueWork) => boolean | Promise<boolean>, verifyAfterRead = false): Promise<SavedState<CatalogueWork>> {
  const work = await readPersonalWorkForReview(id);
  if (!work) return { status: "conflict" };
  if (work.revision === revision) return { status: "unchanged" };
  if (work.revision !== revision + 1 || !(await matches(work))) return { status: "conflict" };
  // Work covers are served under an address with a cache-busting revision,
  // not a historical image resource. Confirm that revision after reading bytes.
  if (verifyAfterRead && (await readPersonalWorkForReview(id))?.revision !== work.revision) return { status: "conflict" };
  return { status: "saved", value: work };
}

export function sameSavedCover(url: string | undefined, bytes: File, signal: AbortSignal) {
  return url?.startsWith("/api/personal-catalogue/") ? matchesSavedCover(url, bytes, signal) : false;
}

export function exactFileAttachment(saved: CatalogueWork, baseline: readonly CatalogueFile[], fileIds: readonly string[]) {
  const existing = new Set(baseline.map(entry => entry.associationId));
  const wanted = new Set(fileIds.filter(id => !baseline.some(entry => entry.fileId === id)));
  const added = saved.files.filter(entry => !existing.has(entry.associationId));
  return baseline.every(entry => saved.files.some(file => file.associationId === entry.associationId)) &&
    added.length === wanted.size && new Set(added.map(entry => entry.fileId)).size === wanted.size &&
    added.every(entry => wanted.has(entry.fileId));
}

export function exactFileDetachment(saved: CatalogueWork, baseline: readonly CatalogueFile[], associationId: string) {
  return saved.files.length === baseline.length - 1 && !saved.files.some(entry => entry.associationId === associationId) &&
    saved.files.every(entry => baseline.some(before => before.associationId === entry.associationId));
}

// Exact errors returned before committing these catalogue mutations; do not
// trust proxy status codes or generic error bodies as proof a write failed.
const definiteRejections = new Set([
  "Choose up to 100 library PDFs.",
  "Work or PDF not found.", "Work or library file not found.", "File association not found.", "File or page not found.",
  "Check the reading range, volume and part numbers.", "Admin privileges required to change the publisher.",
  "Enter a valid publisher name up to 160 characters.", "File Info is missing from the upload.",
  "Work Info is missing from the upload.", "Edit the canonical Catalogue Work instead.", "Choose a valid PDF page for the cover.",
  "Work or edition not found.", "Choose the PDF association to update its edition.",
  "Enter a valid publication year.", "Enter a title.", "Page one must be a positive integer.",
  "Enter a whole number of pages, starting at zero.", "Choose an image smaller than 6 MB.",
  "Couldn’t read this image upload.", "Choose an image to upload.", "Choose a PNG, JPEG, or WebP image.",
]);

export async function privateWrite(path: string, id: string, options: RequestOptions, identity: "personal" | "logical" = "personal") {
  return requestBody(path, workInfoWrite(options), async response => {
    const data = await readJsonSafe<{ catalogueWork: CatalogueWork; error?: string }>(response);
    if (!response.ok) {
      const message = data?.error || "Couldn’t save the Library change.";
      if (response.status >= 400 && response.status < 500 && definiteRejections.has(message)) {
        throw new MutationRejectedError(message);
      }
      throw new Error(message);
    }
    return acknowledgedCatalogueWork(data!, id, identity);
  });
}

export function savedNames(values: readonly string[], max = 64) {
  return [...new Set(values.map(value => value.trim().slice(0, 120)).filter(Boolean))].slice(0, max);
}

type FileIntent = FileBibliography & {
  firstPage: number; endPage: number | null; volumeIndex: number | null; partIndex: number | null;
  editionLabel?: string; clearCover?: boolean; coverPage?: number;
};

export async function matchesPrivateFile(saved: CatalogueFile, baseline: CatalogueFile, expected: FileIntent, signal: AbortSignal, image?: File) {
  if (saved.fileId !== baseline.fileId || saved.sourceId !== baseline.sourceId || saved.path !== baseline.path ||
      saved.pageRange.start !== expected.firstPage || saved.pageRange.end !== expected.endPage ||
      (saved.volumeIndex ?? null) !== expected.volumeIndex || (saved.partIndex ?? null) !== expected.partIndex ||
      (saved.editionLabel || "") !== (expected.editionLabel ?? "").trim().slice(0, 240) ||
      saved.title !== (expected.title ?? "").trim().slice(0, 240) ||
      saved.introduction !== (expected.introduction ?? "").trim().slice(0, 24000) ||
      !["authors", "translators", "editors"].every(field => {
        const role = field as "authors" | "translators" | "editors";
        return JSON.stringify(saved[role]) === JSON.stringify(savedNames(expected[role] ?? []));
      }) ||
      saved.edition.publisher.trim().toLowerCase() !== (expected.publisher ?? baseline.edition.publisher).trim().toLowerCase()
  ) return false;
  if (image) return saved.coverPdfPage === expected.coverPage && sameSavedCover(saved.coverUrl, image, signal);
  return expected.clearCover ? !saved.coverUrl : saved.coverUrl === baseline.coverUrl;
}
