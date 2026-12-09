import type { QuoteChatRequest } from "./quoteConversationService";
import { MAX_PAGE_ATTACHMENTS, normalizePageAttachment } from "../../../shared/knowledgeIdentity.mjs";

// Session storage survives a reload in this tab without sharing private passages
// with other tabs or retaining them as an account-wide persistent draft cache.
const PREFIX = "plato:pending-chat:v1:";
export function pendingConversationKey(userId: string, workId: string, quoteId?: number | null) {
  return PREFIX + JSON.stringify([userId, workId, quoteId ?? null]);
}

export function readPendingConversation(key: string | null): QuoteChatRequest | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as QuoteChatRequest;
    const scope = JSON.parse(key.slice(PREFIX.length)) as unknown;
    if (!key.startsWith(PREFIX) || !Array.isArray(scope) || scope.length !== 3 ||
        (value?.quoteId ?? null) !== scope[2]) return null;
    if (typeof value?.requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.requestId)
        || typeof value.message !== "string" || typeof value.model !== "string"
        || !["chat", "analyze", "translate"].includes(value.tool)
        || (value.replaceLatestTurn !== undefined && typeof value.replaceLatestTurn !== "boolean")
        || (value.expectedRevision !== undefined && typeof value.expectedRevision !== "string")
        || (value.quotedTexts !== undefined && (!Array.isArray(value.quotedTexts) || value.quotedTexts.some(text => typeof text !== "string")))
        || (value.pageAttachments !== undefined && (!Array.isArray(value.pageAttachments) || value.pageAttachments.length > MAX_PAGE_ATTACHMENTS || value.pageAttachments.some(ref => !normalizePageAttachment(ref))))
        || (value.selectedTools !== undefined && (!Array.isArray(value.selectedTools) || value.selectedTools.some(tool => !tool || typeof tool !== "object" || typeof tool.title !== "string" || typeof tool.prompt !== "string")))) return null;
    return value;
  } catch { return null; }
}

export function retainPendingConversation(key: string, payload: QuoteChatRequest) {
  try {
    sessionStorage.setItem(key, JSON.stringify(payload));
    return true;
  } catch { return false; }
}

export function releasePendingConversation(key: string | null, requestId?: string) {
  if (!key || !requestId) return;
  try {
    if (readPendingConversation(key)?.requestId === requestId) sessionStorage.removeItem(key);
  } catch { /* Storage may be disabled. */ }
}

// History can expose a durable terminal outcome for a particular operation.
// A mere matching transcript/revision is not proof that a pending send committed.
// Successful sends still require the existing idempotent receipt/replay path.
export function acknowledgeConversationHistory(key: string | null, terminalRequestId: string | null | undefined): boolean {
  if (!terminalRequestId || readPendingConversation(key)?.requestId !== terminalRequestId) return false;
  releasePendingConversation(key, terminalRequestId);
  return true;
}

export function clearPendingConversations() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(PREFIX)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage may be disabled. */ }
}
