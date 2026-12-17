import { useEffect, useState, useSyncExternalStore } from "react";
import { createAccountController, isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { queryRevision } from "../application/queryInvalidation";
import { requestBody } from "../utils/APIClient";
import { localCalendarDay } from "../utils/localCalendarDay";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

export type PalaceDayQuote = { id: number; text: string; title: string; pageNumber: number | null; createdAt: string };
export type PalaceDayConversation = { id: number; workId: string; workTitle: string; title: string; createdAt: string };
type DayRows = { quotes: PalaceDayQuote[]; conversations: PalaceDayConversation[] };
type DayFailure = { scope: AccountScope; key: string; attempt: number; error: string };
const DAY_CACHE_SIZE = 16;

function id(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

async function fetchDay(day: string, signal: AbortSignal): Promise<DayRows> {
  const query = new URLSearchParams(localCalendarDay(day));
  return requestBody(`/api/palace/day?${query}`, { signal, cache: "no-store" }, async response => {
    const data = await readJsonSafe<DayRows>(response);
    if (!response.ok) throw new Error(getApiErrorMessage(data, "Couldn’t load that day."));
    if (!data || !Array.isArray(data.quotes) || !Array.isArray(data.conversations) ||
      !data.quotes.every(q => q && id(q.id) && typeof q.text === "string" && typeof q.title === "string") ||
      !data.conversations.every(c => c && id(c.id) && typeof c.workId === "string" && Boolean(c.workId) &&
        typeof c.workTitle === "string" && typeof c.title === "string")) {
      throw new Error("The server returned an unexpected calendar response.");
    }
    return data;
  });
}

export function usePalaceDay(scope: AccountScope, day: string) {
  const [failure, setFailure] = useState<DayFailure>();
  const [cache, setCache] = useState<{ scope: AccountScope; days: Map<string, DayRows> }>();
  const [attempt, setAttempt] = useState(0);
  const quoteView = queryRevision(scope, "quoteSearch");
  const talkView = queryRevision(scope, "workConversations");
  const quotes = useSyncExternalStore(quoteView.subscribe, quoteView.getSnapshot);
  const conversations = useSyncExternalStore(talkView.subscribe, talkView.getSnapshot);
  const key = JSON.stringify([day, quotes, conversations]);

  useEffect(() => {
    if (!day || !isCurrentAccountScope(scope)) return;
    const controller = createAccountController(scope);
    const isCurrent = () => !controller.signal.aborted && isCurrentAccountScope(scope) &&
      quoteView.getSnapshot() === quotes && talkView.getSnapshot() === conversations;
    void fetchDay(day, controller.signal).then(rows => {
      if (!isCurrent()) return;
      setCache(previous => {
        const days = new Map(previous?.scope === scope ? previous.days : undefined);
        days.delete(key);
        days.set(key, rows);
        if (days.size > DAY_CACHE_SIZE) {
          const oldest = days.keys().next();
          if (!oldest.done) days.delete(oldest.value);
        }
        return { scope, days };
      });
    }, error => {
      if (isCurrent()) setFailure({ scope, key, attempt, error: error instanceof Error ? error.message : "Couldn’t load that day." });
    });
    return () => controller.abort();
  }, [scope, day, key, attempt, quoteView, talkView, quotes, conversations]);

  // A previously loaded date can render immediately while its request is
  // revalidated. Changing the date never borrows rows from its predecessor.
  const rows = day && cache?.scope === scope ? cache.days.get(key) : undefined;
  const error = day && !rows && failure?.scope === scope && failure.key === key && failure.attempt === attempt
    ? failure.error : undefined;
  return { rows, error, loading: Boolean(day && !rows && !error),
    retry: () => setAttempt(previous => previous + 1) };
}
