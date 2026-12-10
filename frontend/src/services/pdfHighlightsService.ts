import type { PdfHighlightAppearance } from "../domain/pdf";
import type { AccountScope } from "../application/accountScope";
import { acquireMutationResources } from "../application/mutationAdmission";
import { runMutation } from "../application/mutationLifecycle";
import { invalidateQueries } from "../application/queryInvalidation";
import { accountKeyedQuery } from "../application/sharedQuery";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, mutationResponseError, readJsonSafe } from "../utils/apiResponse";

export interface PdfHighlight extends PdfHighlightAppearance {
  id: number;
  work_id: string;
  logical_work_id?: string;
  text: string;
  page_number: number;
  source_pdf?: string | null;
  source_association_id?: string | null;
  created_at: string;
}

function highlightsPath(workId: string) {
  return `/api/works/${encodeURIComponent(workId)}/highlights`;
}

export const pdfHighlightsQuery = accountKeyedQuery(
  "pdfHighlights",
  (workId, signal) =>
    requestBody(highlightsPath(workId), { signal }, async (response) => {
      const data = await readJsonSafe<{ success?: boolean; highlights?: PdfHighlight[] }>(response);
      if (!response.ok || data?.success !== true || !Array.isArray(data.highlights)) {
        throw new Error(getApiErrorMessage(data, "Couldn’t load highlights."));
      }
      return data.highlights;
    }),
  "readerHighlights",
);

function acquireHighlightSlot(scope: AccountScope, workId: string) {
  const owner = pdfHighlightsQuery(scope, workId);
  const release = acquireMutationResources(scope, [{ domain: "pdf-highlight", id: workId }]);
  if (!release) return undefined;
  try {
    const resume = owner.suspendReads();
    return () => {
      release();
      resume();
    };
  } catch (error) {
    release();
    throw error;
  }
}

async function runHighlightMutation<T>(
  scope: AccountScope,
  workId: string,
  execute: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const outcome = await runMutation<undefined, T>(
    scope,
    () => acquireHighlightSlot(scope, workId),
    {
      prepare: () => undefined,
      execute: (_prepared, signal) => execute(signal),
      reconcile: () => {},
      invalidateDependents: () => invalidateQueries(scope, "highlightContent"),
    },
  );
  if (outcome.kind === "acknowledged") return outcome.value;
  if (outcome.kind === "not-admitted") {
    throw new Error(outcome.reason === "retired" ? "Account session changed." : "Another highlight change is in progress.");
  }
  throw outcome.error instanceof Error ? outcome.error : new Error("Highlight update failed.");
}

export async function createPdfHighlight(
  scope: AccountScope,
  workId: string,
  payload: PdfHighlightAppearance & {
    text: string;
    pageNumber: number;
    sourcePdf?: string;
    sourceAssociationId?: string;
  },
): Promise<PdfHighlight> {
  return runHighlightMutation(scope, workId, (signal) =>
    requestBody(
      highlightsPath(workId),
      {
        method: "POST",
        body: JSON.stringify(payload),
        signal,
      },
      async (response) => {
        const data = await readJsonSafe<{ success?: boolean; highlight?: PdfHighlight }>(response);
        if (
          !response.ok ||
          data?.success !== true ||
          !data.highlight ||
          !Number.isSafeInteger(data.highlight.id) ||
          typeof data.highlight.text !== "string"
        ) {
          throw mutationResponseError(response, data, "Couldn’t save highlight.", [400, 404]);
        }
        return data.highlight;
      },
    ),
  );
}

export async function updatePdfHighlight(
  scope: AccountScope,
  workId: string,
  highlightId: number,
  appearance: PdfHighlightAppearance,
): Promise<void> {
  await runHighlightMutation(scope, workId, (signal) =>
    requestBody(`${highlightsPath(workId)}/${highlightId}`, {
      method: "PATCH", body: JSON.stringify(appearance), signal,
    }, async (response) => {
      const data = await readJsonSafe<{ success?: boolean }>(response);
      if (!response.ok || data?.success !== true) {
        throw mutationResponseError(response, data, "Couldn’t update highlight.", [400, 404]);
      }
    }),
  );
}

export async function deletePdfHighlight(
  scope: AccountScope,
  workId: string,
  highlightId: number,
): Promise<void> {
  await runHighlightMutation(scope, workId, (signal) =>
    requestBody(
      `${highlightsPath(workId)}/${highlightId}`,
      { method: "DELETE", signal },
      async (response) => {
        const data = await readJsonSafe<{ success?: boolean }>(response);
        if (!response.ok || data?.success !== true) {
          throw mutationResponseError(response, data, "Couldn’t remove highlight.", [400, 404]);
        }
      },
    ),
  );
}
