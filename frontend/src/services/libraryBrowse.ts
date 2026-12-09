import { accountQuery } from "../application/sharedQuery";
import type { ExploreResponse, Work } from "../types";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { isGuestSession, readGuestActivity } from "./guestActivity";

export type BrowseSection = "showcase" | "catalogue";
type BrowseResult = { works: Work[]; error?: string };

async function retrieve(section: BrowseSection, signal: AbortSignal): Promise<BrowseResult> {
  const result = await requestBody(`/api/explore?section=${section}`, { signal }, async response => {
    const payload = await readJsonSafe<Partial<ExploreResponse> & { error?: string }>(response);
    if (!response.ok || !payload) {
      const error = getApiErrorMessage(payload, "Could not load books.");
      if (response.status === 401 || response.status === 403) return { works: [], error };
      throw new Error(error);
    }
    return { works: section === "showcase" ? payload.showcase ?? [] : [
      ...(payload.catalogue?.with_cover ?? []), ...(payload.catalogue?.without_cover ?? []),
    ] };
  });
  if (!result.error && section === "showcase" && isGuestSession()) {
    const workIds = readGuestActivity().filter(entry => !entry.read && (entry.page ?? 0) > 0).map(entry => entry.workId);
    if (workIds.length) {
      try {
        const history = await requestBody("/api/search", { method: "POST", body: JSON.stringify({ q: "", workIds }), signal }, async response => {
          const data = await readJsonSafe<{ results?: Work[] }>(response);
          return response.ok ? data?.results : undefined;
        });
        if (history) result.works = [...new Map([...history, ...result.works].map(work => [work.id, work])).values()];
      } catch { /* Keep available suggestions if guest history cannot be resolved. */ }
    }
  }
  signal.throwIfAborted();
  return result;
}

export const showcaseQuery = accountQuery<BrowseResult>("showcase", signal => retrieve("showcase", signal), undefined, "showcase");
export const catalogueBrowseQuery = accountQuery<BrowseResult>("catalogue-browse", signal => retrieve("catalogue", signal), undefined, "catalogueBrowse");
