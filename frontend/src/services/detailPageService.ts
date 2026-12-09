import { captureAccountScope, requireAccountScope, type AccountScope } from "../application/accountScope";
import { invalidateQueries } from "../application/queryInvalidation";
import { boundedReadingEnd, containsReadingPage, type ReadingRange } from "../../../shared/readingRange.mjs";
import type { Work } from "../types";
import { request, requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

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
  const res = await request(`/api/works/${encodeURIComponent(workId)}`, {
    method: "POST",
    body: JSON.stringify({ action, value, ...options }),
  });
  const data = await readJsonSafe<ApiSuccessResponse>(res);
  if (!res.ok || !data?.success) {
    throw new Error(getApiErrorMessage(data, "Couldn’t update book."));
  }
  requireAccountScope(account);
  invalidateQueries(account, action === "read" ? "readingProgress" : "workActivity");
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
  const res = await request(`/api/works/${encodeURIComponent(workId)}`, {
    method: "POST",
    body: JSON.stringify({ action: "rating", value: rating }),
  });
  const data = await readJsonSafe<ApiSuccessResponse>(res);
  if (!res.ok || !data?.success) {
    throw new Error(getApiErrorMessage(data, "Couldn’t update rating."));
  }
  requireAccountScope(account);
  invalidateQueries(account, "workActivity");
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
  const res = await request(
    `/api/works/${encodeURIComponent(workId)}/progress`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  const data = await readJsonSafe<ProgressResponse>(res);
  if (!res.ok || !data) {
    throw new Error(getApiErrorMessage(data, "Couldn’t save progress."));
  }
  requireAccountScope(account);
  if (data.success) invalidateQueries(account, "readingProgress");
  return data;
}

export async function removeProgressBookmark(workId: string, associationId: string, pageNumber: number): Promise<void> {
  const account = captureAccountScope();
  const res = await request(`/api/works/${encodeURIComponent(workId)}/progress/bookmark`, {
    method: "DELETE", body: JSON.stringify({ associationId, pageNumber }),
  });
  const data = await readJsonSafe<ApiSuccessResponse>(res);
  if (!res.ok || !data?.success) throw new Error(getApiErrorMessage(data, "Couldn’t remove bookmark."));
  requireAccountScope(account);
  invalidateQueries(account, "readingProgress");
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
  const res = await request(
    `/api/works/${encodeURIComponent(workId)}/report-file-issue`,
    {
      method: "POST",
      body: JSON.stringify({
        issue_type: payload.issueType,
        page_number: payload.pageNumber,
        details: payload.details,
      }),
    },
  );
  const data = await readJsonSafe<ReportWorkFileIssueResponse>(res);
  if (!res.ok || !data) {
    throw new Error(getApiErrorMessage(data, "Couldn’t report PDF issue."));
  }
  return data;
}
