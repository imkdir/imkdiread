import { isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { conversationRecord, conversationDraft, restoreRecovery, resolveRecovery } from "../application/mutationAdmission";
import type { QuoteChatRequest } from "./quoteConversationService";
import { personalReaderId } from "../../../shared/readerIdentity.mjs";
import { MAX_PAGE_ATTACHMENTS, normalizePageAttachment } from "../../../shared/knowledgeIdentity.mjs";

// Session storage survives a reload in this tab without sharing private passages
// with other tabs or retaining them as an account-wide persistent draft cache.
const PREFIX = "plato:pending-chat:v1:";
const memory = new Map<string, string>();
const requestIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const conversationReceipt = (requestId: string) => `chat:${requestId}`;
export function pendingConversationKey(userId: string, workId: string, quoteId?: number | null, logicalId?: string) {
  return PREFIX + JSON.stringify(logicalId && logicalId !== workId ? [userId, workId, quoteId ?? null, logicalId] : [userId, workId, quoteId ?? null]);
}
function identity(key: string) {
  try {
    const value = JSON.parse(key.slice(PREFIX.length));
    if (key.startsWith(PREFIX) && Array.isArray(value) && (value.length === 3 || value.length === 4) && typeof value[0] === "string" && typeof value[1] === "string" && (value[2] === null || Number.isSafeInteger(value[2])) && (value[3] === undefined || typeof value[3] === "string"))
      return { userId: value[0] as string, workId: value[1] as string, quoteId: value[2] as number | null, logicalId: (value[3] ?? value[1]) as string };
  } catch { /* Invalid persisted key. */ }
}
export function pendingConversationWorkId(key: string | null) { return key ? identity(key)?.workId : undefined; }
export function pendingConversationResources(key: string) {
  const id = identity(key);
  return id ? [id.quoteId ? conversationRecord(id.quoteId) : conversationDraft(id.logicalId)] : [];
}
function keys() {
  const result = new Set(memory.keys());
  try { for (let i = 0; i < sessionStorage.length; i++) { const key = sessionStorage.key(i); if (key?.startsWith(PREFIX)) result.add(key); } } catch { /* Storage may be disabled. */ }
  return result;
}
function readStored(key: string) {
  try { return JSON.parse(memory.get(key) ?? sessionStorage.getItem(key) ?? "null"); }
  catch { return null; }
}
export function pendingConversationId(key: string | null): string | undefined {
  if (!key) return;
  const value = readStored(key);
  return typeof value?.requestId === "string" && requestIdPattern.test(value.requestId) &&
    (value.receiptOnly === true || readPendingConversation(key)) ? value.requestId : undefined;
}
export function findPendingConversationKey(userId: string, workId: string, quoteId?: number | null, logicalId?: string, membershipId?: string) {
  const exact = pendingConversationKey(userId, workId, quoteId, logicalId);
  if (pendingConversationId(exact)) return exact;
  const privateAlias = membershipId && personalReaderId(membershipId);
  for (const key of keys()) {
    const id = identity(key);
    if (id?.userId !== userId || id.quoteId !== (quoteId ?? null)) continue;
    if ((quoteId || id.workId === workId || id.logicalId === (logicalId || workId) || id.workId === privateAlias) && pendingConversationId(key)) return key;
  }
  return exact;
}
export function restorePendingConversationAdmissions(scope: AccountScope) {
  if (!scope.accountId || !isCurrentAccountScope(scope)) return;
  for (const key of keys()) {
    if (identity(key)?.userId !== scope.accountId) continue;
    const requestId = pendingConversationId(key);
    if (requestId) restoreRecovery(scope, conversationReceipt(requestId), pendingConversationResources(key));
  }
}

export function readPendingConversation(key: string | null): QuoteChatRequest | null {
  if (!key) return null;
  try {
    let raw = memory.get(key);
    if (!raw) { try { raw = sessionStorage.getItem(key) ?? undefined; } catch { /* In-memory recovery remains available. */ } }
    if (!raw) return null;
    const value = JSON.parse(raw) as QuoteChatRequest;
    const scope = identity(key);
    if (!scope || (value?.quoteId ?? null) !== scope.quoteId) return null;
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
  const raw = JSON.stringify(payload);
  memory.set(key, raw);
  try {
    sessionStorage.setItem(key, raw);
    return true;
  } catch { return false; }
}

export function releasePendingConversation(scope: AccountScope, key: string | null, requestId?: string) {
  if (!key || !requestId || !isCurrentAccountScope(scope) || identity(key)?.userId !== scope.accountId || pendingConversationId(key) !== requestId) return;
  memory.delete(key);
  try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
  resolveRecovery(scope, conversationReceipt(requestId));
}

// History can expose a durable terminal outcome for a particular operation.
// A mere matching transcript/revision is not proof that a pending send committed.
// Successful sends still require the existing idempotent receipt/replay path.
export function acknowledgeConversationHistory(scope: AccountScope, key: string | null, terminalRequestId: string | null | undefined): boolean {
  if (!terminalRequestId || pendingConversationId(key) !== terminalRequestId) return false;
  releasePendingConversation(scope, key, terminalRequestId);
  return true;
}

export function retireConversationPayloads(scope: AccountScope) {
  for (const key of keys()) {
    if (identity(key)?.userId !== scope.accountId) continue;
    const requestId = pendingConversationId(key);
    if (requestId) {
      const receipt = JSON.stringify({ requestId, receiptOnly: true });
      memory.set(key, receipt);
      try { sessionStorage.setItem(key, receipt); } catch { /* Keep the receipt in memory. */ }
    } else {
      memory.delete(key);
      try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
    }
  }
}
