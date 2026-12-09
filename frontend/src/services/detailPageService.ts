import { boundedReadingEnd, containsReadingPage, type ReadingRange } from "../../../shared/readingRange.mjs";
import type { Work } from "../types";
import { request } from "../utils/APIClient";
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
  const res = await request(`/api/works/${encodeURIComponent(workId)}`, { signal });
  const data = await readJsonSafe<WorkResponse>(res);
  signal?.throwIfAborted();
  if (res.status === 404) {
    return null;
  }

  if (!res.ok || data?.error) {
    throw new Error(getApiErrorMessage(data, "Couldn’t load book."));
  }

  if (data && isGuestSession()) {
    try {
      updateGuestWork(workId, { openedAt: new Date().toISOString() });
    } catch {
      // A full or unavailable browser store should not stop guests opening a book.
    }
    return applyGuestActivity(data);
  }
  return data;
}

export async function updateWorkAction(
  workId: string,
  action: DetailToggleAction,
  value: boolean,
  options?: { notifyWant?: boolean },
): Promise<void> {
  if (isGuestSession()) {
    updateGuestWork(workId, {
      [action]: value,
      ...(action === "shelved" && { shelvedAt: value ? new Date().toISOString() : undefined }),
    });
    if (action === "read") window.dispatchEvent(new Event("plato-reading-progress-saved"));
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
  window.dispatchEvent(new Event("plato-catalogue-changed"));
  if (action === "read") window.dispatchEvent(new Event("plato-reading-progress-saved"));
}

export async function updateWorkRating(
  workId: string,
  rating: number,
): Promise<void> {
  if (isGuestSession()) {
    updateGuestWork(workId, { rating });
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
  window.dispatchEvent(new Event("plato-catalogue-changed"));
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
    window.dispatchEvent(new Event("plato-reading-progress-saved"));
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
  if (data.success) window.dispatchEvent(new Event("plato-reading-progress-saved"));
  return data;
}

export async function removeProgressBookmark(workId: string, associationId: string, pageNumber: number): Promise<void> {
  const res = await request(`/api/works/${encodeURIComponent(workId)}/progress/bookmark`, {
    method: "DELETE", body: JSON.stringify({ associationId, pageNumber }),
  });
  const data = await readJsonSafe<ApiSuccessResponse>(res);
  if (!res.ok || !data?.success) throw new Error(getApiErrorMessage(data, "Couldn’t remove bookmark."));
  window.dispatchEvent(new Event("plato-reading-progress-saved"));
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
