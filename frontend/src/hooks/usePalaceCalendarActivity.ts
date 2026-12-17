import { useEffect, useState, useSyncExternalStore } from "react";
import { createAccountController, isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { queryRevision } from "../application/queryInvalidation";
import { requestBody } from "../utils/APIClient";
import { readJsonSafe } from "../utils/apiResponse";

type MonthActivity = { quoteDates: string[]; conversationDates: string[] };

export function usePalaceCalendarActivity(scope: AccountScope, active: boolean, start: string, end: string) {
  const quotes = queryRevision(scope, "quoteSearch");
  const conversations = queryRevision(scope, "workConversations");
  const quoteRevision = useSyncExternalStore(quotes.subscribe, quotes.getSnapshot);
  const conversationRevision = useSyncExternalStore(conversations.subscribe, conversations.getSnapshot);
  const revision = `${quoteRevision}:${conversationRevision}`;
  const [snapshot, setSnapshot] = useState<{ scope: AccountScope; start: string; end: string; revision: string; data: MonthActivity }>();

  useEffect(() => {
    if (!active || !isCurrentAccountScope(scope)) return;
    const controller = createAccountController(scope);
    const query = new URLSearchParams({ start, end });
    void requestBody(`/api/palace/calendar-activity?${query}`, { signal: controller.signal, cache: "no-store" }, async response => {
      const data = await readJsonSafe<MonthActivity>(response);
      if (response.ok && data && Array.isArray(data.quoteDates) && Array.isArray(data.conversationDates) &&
        data.quoteDates.every(value => typeof value === "string") && data.conversationDates.every(value => typeof value === "string") &&
        !controller.signal.aborted && isCurrentAccountScope(scope) &&
        quoteRevision === quotes.getSnapshot() && conversationRevision === conversations.getSnapshot()) {
        setSnapshot({ scope, start, end, revision, data });
      }
    }).catch(() => { /* Dots are advisory; selecting a date still uses the independent day query. */ });
    return () => controller.abort();
  }, [scope, active, start, end, revision, quotes, conversations, quoteRevision, conversationRevision]);

  return snapshot?.scope === scope && snapshot.start === start && snapshot.end === end && snapshot.revision === revision
    ? snapshot.data : undefined;
}
