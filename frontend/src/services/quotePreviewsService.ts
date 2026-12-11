import type { AccountScope } from "../application/accountScope";
import { acquireMutationResources, quoteRecord } from "../application/mutationAdmission";
import { runMutation } from "../application/mutationLifecycle";
import { invalidateQueries } from "../application/queryInvalidation";
import { accountQuery } from "../application/sharedQuery";
import { requestBody } from "../utils/APIClient";
import { mutationResponseError, readJsonSafe } from "../utils/apiResponse";

export type PreviewSize = { width: number; height: number };
export type QuoteNote = {
  previewSize?: PreviewSize;
  id: number;
  workId: string;
  text: string;
  title: string;
  authors?: string[];
  needsRecovery: boolean;
  createdAt: string | null;
  tags: string[];
};
export type TagChange = { name: string; present: boolean };
export type QuotePreviewsPayload = { notes: QuoteNote[]; tags: string[] };

export const quotePreviewsQuery = accountQuery<QuotePreviewsPayload>(
  "quote-previews",
  signal =>
    requestBody("/api/quote-previews", { signal }, async response => {
      const data = await readJsonSafe<{ notes?: QuoteNote[]; tags?: string[]; error?: string }>(response);
      if (!response.ok || !data || !Array.isArray(data.notes)) {
        throw new Error(data?.error ?? "Unable to load quotes");
      }
      return { notes: data.notes, tags: data.tags ?? [] };
    }),
  undefined,
  "quotePreviews",
);

export async function fetchQuotePreviewImage(
  id: number,
  signal: AbortSignal,
  timeoutMs = 10_000,
): Promise<Blob | undefined> {
  return requestBody(
    `/api/quote-previews/${id}/image.png`,
    { signal, timeoutMs },
    async response => {
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) {
        return undefined;
      }
      return response.blob();
    },
  );
}

export async function fetchCachedQuotePreview(
  quoteId: number,
  signal: AbortSignal,
): Promise<{ blob: Blob; kind: "pdf-excerpt"; style?: string } | undefined> {
  return requestBody(`/api/quote-share/${quoteId}/cached.png`, { signal }, async response => {
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) return undefined;
    if (response.headers.get("X-Plato-Preview-Kind") !== "pdf-excerpt") return undefined;
    return { blob: await response.blob(), kind: "pdf-excerpt" as const, style: response.headers.get("X-Plato-Preview-Style") || undefined };
  });
}

export async function saveQuotePreviewTags(
  scope: AccountScope,
  ids: readonly number[],
  changes: readonly TagChange[],
) {
  return runMutation(scope, () => acquireMutationResources(scope, ids.map(quoteRecord)), {
    prepare: () => undefined,
    execute: (_, signal) =>
      requestBody(
        "/api/quote-previews/tags",
        { method: "POST", signal, body: JSON.stringify({ ids, changes }) },
        async response => {
          const data = await readJsonSafe<{ notes?: { id: number; tags: string[] }[]; tags?: string[]; error?: string }>(response);
          if (!response.ok || !data?.notes) {
            throw mutationResponseError(response, data, "Couldn’t save hashtag.", [400, 403, 404]);
          }
          return { notes: data.notes, tags: data.tags };
        },
      ),
    reconcile: result => {
      const updated = new Map(result.notes.map(row => [row.id, row.tags]));
      quotePreviewsQuery(scope).update(current => current && ({
        notes: current.notes.map(note => updated.has(note.id) ? { ...note, tags: updated.get(note.id)! } : note),
        tags: result.tags ?? current.tags,
      }));
    },
    invalidateDependents: () => invalidateQueries(scope, "quoteContent"),
  });
}
