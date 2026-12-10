import type { AccountScope } from "../application/accountScope";
import { accountQuery } from "../application/sharedQuery";
import type { InboxNotification } from "../types";
import { requestBody } from "../utils/APIClient";
import { mutationResponseError, readJsonSafe } from "../utils/apiResponse";
import { personalAPI } from "./personalCatalogue";

export const inboxItemsQuery = accountQuery<InboxNotification[]>("inbox-items", async signal => {
  const data = await personalAPI<{ items?: InboxNotification[] }>("/api/inbox", { signal });
  if (!Array.isArray(data.items)) throw new Error("Couldn’t load inbox.");
  return data.items;
});

// Only this endpoint publishes the badge. A list can omit notifications and
// mutation responses can be older than an independent count retrieval.
export const inboxUnreadQuery = accountQuery<number>("inbox-unread-count", async signal => {
  const data = await personalAPI<{ unread_count?: number }>("/api/inbox/unread-count", { signal });
  if (typeof data.unread_count !== "number") throw new Error("Couldn’t load inbox count.");
  return data.unread_count;
});

export function invalidateInbox(scope: AccountScope) {
  inboxItemsQuery(scope).invalidate();
  inboxUnreadQuery(scope).invalidate();
}

export function mutateInbox(
  scope: AccountScope,
  path: string,
  message: string,
  reconcile: (current: InboxNotification[] | undefined) => InboxNotification[] | undefined,
  onAdmitted?: () => void,
) {
  const inbox = inboxItemsQuery(scope);
  return inbox.mutate({
    onAdmitted,
    prepare: () => undefined,
    execute: (_, signal) =>
      requestBody(path, { method: "POST", signal }, async response => {
        const data = await readJsonSafe<{ success?: boolean; error?: string }>(response);
        if (!response.ok || !data?.success) {
          throw mutationResponseError(response, data, message, [400, 403, 404]);
        }
      }),
    reconcile: () => inbox.update(reconcile),
    invalidateDependents: () => inboxUnreadQuery(scope).invalidate(),
  });
}
