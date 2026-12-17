import { useEffect, useState, useSyncExternalStore } from "react";
import { createAccountController, isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { queryRevision } from "../application/queryInvalidation";
import { requestBody } from "../utils/APIClient";
import { localCalendarDay } from "../utils/localCalendarDay";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

export type PalaceDayQuote = { id: number; text: string; title: string; pageNumber: number | null; createdAt: string };
export type PalaceDayConversation = { id: number; workId: string; workTitle: string; title: string; createdAt: string };
type DayRows = { quotes: PalaceDayQuote[]; conversations: PalaceDayConversation[] };
type DayReceipt = { scope: AccountScope; day: string; version: string; rows?: DayRows; error?: string };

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
  const [receipt, setReceipt] = useState<DayReceipt>();
  const [attempt, setAttempt] = useState(0);
  const quoteView = queryRevision(scope, "quoteSearch");
  const talkView = queryRevision(scope, "workConversations");
  const quotes = useSyncExternalStore(quoteView.subscribe, quoteView.getSnapshot);
  const conversations = useSyncExternalStore(talkView.subscribe, talkView.getSnapshot);
  const version = `${quotes}:${conversations}:${attempt}`;

  useEffect(() => {
    if (!day || !isCurrentAccountScope(scope)) return;
    const controller = createAccountController(scope);
    const isCurrent = () => !controller.signal.aborted && isCurrentAccountScope(scope) &&
      quoteView.getSnapshot() === quotes && talkView.getSnapshot() === conversations;
    void fetchDay(day, controller.signal).then(rows => {
      if (isCurrent()) setReceipt({ scope, day, version, rows });
    }, error => {
      if (isCurrent()) setReceipt({ scope, day, version, error: error instanceof Error ? error.message : "Couldn’t load that day." });
    });
    return () => controller.abort();
  }, [scope, day, version, quoteView, talkView, quotes, conversations]);

  const matched = day && receipt?.scope === scope && receipt.day === day && receipt.version === version ? receipt : undefined;
  return { rows: matched?.rows, error: matched?.error, loading: Boolean(day && !matched),
    retry: () => setAttempt(previous => previous + 1) };
}
