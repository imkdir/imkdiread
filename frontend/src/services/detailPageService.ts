import { captureAccountScope, requireAccountScope, type AccountScope } from "../application/accountScope";
import { acquireMutationResources, readingProgress, workActivity, workArtwork } from "../application/mutationAdmission";
import { mutationIssue, runMutation, type MutationOutcome } from "../application/mutationLifecycle";
import { invalidateQueries } from "../application/queryInvalidation";
import { boundedReadingEnd, containsReadingPage, type ReadingRange } from "../../../shared/readingRange.mjs";
import type { Work } from "../types";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, mutationResponseError, readJsonSafe } from "../utils/apiResponse";

import { applyGuestActivity, isGuestSession, readGuestActivity, updateGuestWork } from "./guestActivity";

export type DetailToggleAction = "read" | "liked" | "shelved";

interface ApiSuccessResponse {
  success?: boolean;
  error?: string;
}

interface ProgressResponse extends ApiSuccessResponse {
  read?: boolean;
  association_id?: string;
  page_number?: number;
  page_count?: number;
  progress_saved_at?: string;
}

type WorkResponse = Work & {
  error?: string;
};

export async function fetchWorkById(workId: string, signal?: AbortSignal): Promise<Work | null> {
  const account = captureAccountScope();
  return requestBody(`/api/works/${encodeURIComponent(workId)}`, { signal }, async res => {
    const data = await readJsonSafe<WorkResponse>(res);
    signal?.throwIfAborted();
    if (res.status === 404) return null;
    if (!res.ok || data?.error) throw new Error(getApiErrorMessage(data, "Couldn’t load book."));
    return data && !account.token ? applyGuestActivity(data) : data;
  });
}

// Opening a reader is an application event, not a side effect of a query.
export function recordGuestReaderOpened(scope: AccountScope, workId: string) {
  requireAccountScope(scope);
  if (scope.token) return;
  try {
    updateGuestWork(workId, { openedAt: new Date().toISOString() });
  } catch {
    // A full or unavailable browser store should not stop guests reading.
  }
}

function unwrapMutationOutcome<T>(outcome: MutationOutcome<T>, fallback: string): T {
  if (outcome.kind === "acknowledged") return outcome.value;
  if (outcome.kind === "not-admitted") {
    throw new Error(outcome.reason === "busy" ? "Another change is in progress. Try again." : "Session ended.");
  }
  throw new Error(mutationIssue(outcome, fallback) ?? fallback);
}

export async function uploadWorkArtwork(workId: string, file: File, currentUrl: string | null): Promise<string> {
  const account = captureAccountScope();
  const endpoint = `/api/works/${encodeURIComponent(workId)}/artwork`;
  const fallback = "Couldn’t upload artwork.";
  let conflict = false;
  const outcome = await runMutation(account, () => acquireMutationResources(account, [workArtwork(workId)]), {
    prepare: () => {
      if (file.size > 6 * 1024 * 1024) throw new Error("Choose an image smaller than 6 MB.");
      const body = new FormData();
      body.set("file", file);
      body.set("expectedArtwork", currentUrl ?? "");
      return body;
    },
    execute: (body, signal) => requestBody(endpoint, { method: "PUT", body, signal, timeoutMs: 30_000 }, async res => {
      const data = await readJsonSafe<{ artwork_url?: string; error?: string }>(res);
      if (!res.ok || !data?.artwork_url || !/^\/imgs\/work-artwork\/[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(data.artwork_url)) {
        conflict = res.status === 409;
        throw mutationResponseError(res, data, fallback, [400, 401, 403, 404, 409, 413, 415]);
      }
      return data.artwork_url;
    }),
    reconcile: () => {},
    invalidateDependents: () => invalidateQueries(account, "workArtwork"),
  });
  if (conflict) invalidateQueries(account, "workArtwork");
  return unwrapMutationOutcome(outcome, fallback);
}

export async function updateWorkAction(
  workId: string,
  action: DetailToggleAction,
  value: boolean,
  options?: { notifyWant?: boolean },
): Promise<void> {
  const account = captureAccountScope();
  if (isGuestSession()) {
    updateGuestWork(workId, {
      [action]: value,
      ...(action === "shelved" && { shelvedAt: value ? new Date().toISOString() : undefined }),
    });
    invalidateQueries(account, action === "read" ? "readingProgress" : "workActivity");
    return;
  }
  const change = action === "read" ? "readingProgress" : "workActivity";
  const outcome = await runMutation(account, () => acquireMutationResources(account, [workActivity(workId)]), {
    prepare: () => undefined,
    execute: (_, signal) => requestBody(`/api/works/${encodeURIComponent(workId)}`, {
      method: "POST",
      body: JSON.stringify({ action, value, ...options }),
      signal,
    }, async res => {
      const data = await readJsonSafe<ApiSuccessResponse>(res);
      if (!res.ok || !data?.success) {
        throw mutationResponseError(res, data, "Couldn’t update book.", [400, 403, 404, 409]);
      }
    }),
    reconcile: () => {},
    invalidateDependents: () => invalidateQueries(account, change),
  });
  unwrapMutationOutcome(outcome, "Couldn’t update book.");
}

export async function updateWorkRating(
  workId: string,
  rating: number,
): Promise<void> {
  const account = captureAccountScope();
  if (isGuestSession()) {
    updateGuestWork(workId, { rating });
    invalidateQueries(account, "workActivity");
    return;
  }
  const outcome = await runMutation(account, () => acquireMutationResources(account, [workActivity(workId)]), {
    prepare: () => undefined,
    execute: (_, signal) => requestBody(`/api/works/${encodeURIComponent(workId)}`, {
      method: "POST",
      body: JSON.stringify({ action: "rating", value: rating }),
      signal,
    }, async res => {
      const data = await readJsonSafe<ApiSuccessResponse>(res);
      if (!res.ok || !data?.success) {
        throw mutationResponseError(res, data, "Couldn’t update rating.", [400, 403, 404]);
      }
    }),
    reconcile: () => {},
    invalidateDependents: () => invalidateQueries(account, "workActivity"),
  });
  unwrapMutationOutcome(outcome, "Couldn’t update rating.");
}

export async function saveProgress(
  workId: string,
  payload: {
    note: string;
    pageNumber: number;
    associationId: string;
  },
  range: ReadingRange,
  singleFile: boolean,
): Promise<ProgressResponse> {
  const account = captureAccountScope();
  const pageCount = boundedReadingEnd(range);
  if (pageCount === undefined || !containsReadingPage(range, payload.pageNumber)) {
    throw new Error("Enter a valid page within the file’s reading range.");
  }
  if (isGuestSession()) {
    const previous = readGuestActivity().find(record => record.workId === workId);
    const read = Boolean(previous?.read || (singleFile && pageCount > 0 && payload.pageNumber >= pageCount));
    const savedAt = new Date().toISOString();
    updateGuestWork(workId, { page: payload.pageNumber, read, shelved: false, openedAt: savedAt, progressSavedAt: savedAt,
      progressAssociationId: payload.associationId,
      fileProgress: { ...previous?.fileProgress, [payload.associationId]: { current_page: payload.pageNumber, page_count: pageCount, created_at: savedAt } } });
    invalidateQueries(account, "readingProgress");
    return { success: true, read, association_id: payload.associationId, page_number: payload.pageNumber, page_count: pageCount, progress_saved_at: savedAt };
  }
  const outcome = await runMutation(account, () => acquireMutationResources(account, [readingProgress(workId)]), {
    prepare: () => undefined,
    execute: (_, signal) => requestBody(`/api/works/${encodeURIComponent(workId)}/progress`, {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    }, async res => {
      const data = await readJsonSafe<ProgressResponse>(res);
      if (!res.ok || !data?.success) {
        throw mutationResponseError(res, data, "Couldn’t save progress.", [400, 403, 404, 409]);
      }
      return data;
    }),
    reconcile: () => {},
    invalidateDependents: () => invalidateQueries(account, "readingProgress"),
  });
  return unwrapMutationOutcome(outcome, "Couldn’t save progress.");
}

export async function removeProgressBookmark(workId: string, associationId: string, pageNumber: number): Promise<void> {
  const account = captureAccountScope();
  const outcome = await runMutation(account, () => acquireMutationResources(account, [readingProgress(workId)]), {
    prepare: () => undefined,
    execute: (_, signal) => requestBody(`/api/works/${encodeURIComponent(workId)}/progress/bookmark`, {
      method: "DELETE",
      body: JSON.stringify({ associationId, pageNumber }),
      signal,
    }, async res => {
      const data = await readJsonSafe<ApiSuccessResponse>(res);
      if (!res.ok || !data?.success) {
        throw mutationResponseError(res, data, "Couldn’t remove bookmark.", [400, 403, 404]);
      }
    }),
    reconcile: () => {},
    invalidateDependents: () => invalidateQueries(account, "readingProgress"),
  });
  unwrapMutationOutcome(outcome, "Couldn’t remove bookmark.");
}

export function buildLocalPdfUrl(
  fileUrl: string,
  currentPage?: number | null,
): string {
  const pdfParams = ["view=FitH"];
  if (currentPage) {
    pdfParams.unshift(`page=${currentPage}`);
  }
  return `${fileUrl.split("#", 1)[0]}#${pdfParams.join("&")}`;
}

interface ReportWorkFileIssueResponse extends ApiSuccessResponse {
  notified_admins?: number;
}

export type WorkFileIssueType = "blank_or_missing_pages" | "other_issue";

export async function reportWorkFileIssue(
  workId: string,
  payload: {
    issueType: WorkFileIssueType;
    pageNumber?: number;
    details?: string;
  },
): Promise<ReportWorkFileIssueResponse> {
  return requestBody(
    `/api/works/${encodeURIComponent(workId)}/report-file-issue`,
    {
      method: "POST",
      body: JSON.stringify({
        issue_type: payload.issueType,
        page_number: payload.pageNumber,
        details: payload.details,
      }),
    },
    async res => {
      const data = await readJsonSafe<ReportWorkFileIssueResponse>(res);
      if (!res.ok || !data) {
        throw new Error(getApiErrorMessage(data, "Couldn’t report PDF issue."));
      }
      return data;
    },
  );
}
