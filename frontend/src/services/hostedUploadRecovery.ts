import { isCurrentAccountScope, requireAccountScope, type AccountScope } from "../application/accountScope";
import { hostedFiles, restoreRecovery, resolveRecovery } from "../application/mutationAdmission";
import { MutationRejectedError } from "../application/mutationLifecycle";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

// The binary stays in memory, never in storage. After a reload we can check
// the receipt but cannot silently replay a different File under the same ID.
const PREFIX = "plato:hosted-upload:v1:";
export type HostedUpload = Readonly<{ id: string; filename: string; exact: boolean; file?: File }>;
const sessions = new WeakMap<AccountScope, Map<string, HostedUpload>>();
const retiredReceipts = new Map<string, HostedUpload>();
const receipt = (id: string) => `hosted-upload:${id}`;
function key(scope: AccountScope, workId: string) { return PREFIX + JSON.stringify([scope.accountId, workId]); }
function entries(scope: AccountScope) {
  let values = sessions.get(scope);
  if (!values) { values = new Map(); sessions.set(scope, values); }
  return values;
}
export function pendingHostedUpload(scope: AccountScope, workId: string): HostedUpload | undefined {
  if (!scope.accountId || !isCurrentAccountScope(scope)) return;
  const storageKey = key(scope, workId);
  const inMemory = sessions.get(scope)?.get(workId) ?? retiredReceipts.get(storageKey);
  if (inMemory) return inMemory;
  try {
    const raw = sessionStorage.getItem(storageKey);
    const value = JSON.parse(raw ?? "null");
    if (typeof value?.id === "string" && /^[0-9a-f-]{36}$/i.test(value.id) && typeof value.filename === "string" && typeof value.exact === "boolean")
      return { id: value.id, filename: value.filename, exact: value.exact };
  } catch { /* Storage may be unavailable. */ }
}
export function restoreHostedUploadAdmission(scope: AccountScope, workId: string) {
  const upload = pendingHostedUpload(scope, workId);
  if (upload) restoreRecovery(scope, receipt(upload.id), [hostedFiles(workId)]);
  return upload;
}
export const hostedUploadReceipt = receipt;
export function retainHostedUpload(scope: AccountScope, workId: string, file: File, customName?: string): HostedUpload {
  requireAccountScope(scope);
  if (pendingHostedUpload(scope, workId)) throw new Error("Recover the earlier upload before starting a new one.");
  const upload = { id: crypto.randomUUID(), filename: customName ?? file.name, exact: true, file };
  entries(scope).set(workId, upload);
  try { sessionStorage.setItem(key(scope, workId), JSON.stringify({ id: upload.id, filename: upload.filename, exact: upload.exact })); } catch { /* Memory still owns the receipt. */ }
  return upload;
}
// A cancelled transport is not evidence that publication failed. Keep its
// receipt, but retire the binary so recovery can only check, never resend it.
export function stopHostedUploadReplay(scope: AccountScope, workId: string, id: string) {
  const upload = pendingHostedUpload(scope, workId);
  if (!upload || upload.id !== id) return;
  const retained = { id: upload.id, filename: upload.filename, exact: upload.exact };
  entries(scope).set(workId, retained);
  try { sessionStorage.setItem(key(scope, workId), JSON.stringify(retained)); } catch { /* Memory still owns the receipt. */ }
}
export function releaseHostedUpload(scope: AccountScope, workId: string, id: string) {
  if (!isCurrentAccountScope(scope) || pendingHostedUpload(scope, workId)?.id !== id) return;
  entries(scope).delete(workId);
  retiredReceipts.delete(key(scope, workId));
  try { sessionStorage.removeItem(key(scope, workId)); } catch { /* Storage may be unavailable. */ }
  resolveRecovery(scope, receipt(id));
}
export function retireHostedUploadPayloads(scope: AccountScope) {
  for (const [workId, upload] of sessions.get(scope) ?? []) {
    const entry = key(scope, workId);
    const retained = { id: upload.id, filename: "PDF upload", exact: false };
    try { sessionStorage.setItem(entry, JSON.stringify(retained)); }
    catch { retiredReceipts.set(entry, retained); }
  }
  sessions.delete(scope);
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const entry = sessionStorage.key(i);
      if (!entry?.startsWith(PREFIX) || JSON.parse(entry.slice(PREFIX.length))[0] !== scope.accountId) continue;
      const value = JSON.parse(sessionStorage.getItem(entry) ?? "null");
      if (typeof value?.id === "string") {
        const retained = { id: value.id, filename: "PDF upload", exact: false };
        try { sessionStorage.setItem(entry, JSON.stringify(retained)); }
        catch { retiredReceipts.set(entry, retained); }
      }
    }
  } catch { /* Storage may be unavailable. */ }
}
export class HostedUploadSuperseded extends Error {}
export type HostedUploadAcknowledgement = { filename: string; associationId: string; associationVersion?: string; version?: string; documentVersion?: string; documentUrl?: string };
export async function executeHostedUpload(scope: AccountScope, workId: string, upload: HostedUpload, signal: AbortSignal = scope.signal): Promise<HostedUploadAcknowledgement> {
  requireAccountScope(scope);
  if (!upload.file) throw new Error("The original PDF is no longer retained by this tab.");
  const form = new FormData();
  form.append("requestId", upload.id);
  form.append("filename", upload.filename);
  if (upload.exact) form.append("exactFilename", "true");
  form.append("file", upload.file);
  return requestBody(`/api/works/${encodeURIComponent(workId)}/files`, { method: "POST", body: form, timeoutMs: 180_000, signal }, async response => {
    const result = await readJsonSafe<Partial<HostedUploadAcknowledgement> & { success?: boolean; error?: string; receiptConflict?: boolean }>(response);
    if (!response.ok || result?.success !== true || typeof result.filename !== "string" || !result.filename || typeof result.associationId !== "string" || !result.associationId) {
      const message = getApiErrorMessage(result, `Couldn’t upload ${upload.filename}.`);
      if (response.status === 409 && result?.receiptConflict === true) throw new HostedUploadSuperseded(message);
      if (typeof result?.error === "string" && ([400, 404, 413, 422].includes(response.status) || (response.status === 409 && result.receiptConflict === false))) throw new MutationRejectedError(message);
      throw new Error(message);
    }
    return { ...result, filename: result.filename, associationId: result.associationId };
  });
}
// A positive receipt is durable commitment evidence, even if the association
// has subsequently changed. Absence is not a negative commitment witness.
export async function checkHostedUploadReceipt(scope: AccountScope, id: string, recover = false, signal: AbortSignal = scope.signal) {
  requireAccountScope(scope);
  return requestBody(`/api/hosted-upload-receipts/${encodeURIComponent(id)}`, { method: recover ? "POST" : "GET", signal }, async response => {
    const result = await readJsonSafe<{ requestId?: string; committed?: boolean }>(response);
    if (!response.ok || result?.requestId !== id || typeof result.committed !== "boolean") throw new Error("Couldn’t check the upload receipt.");
    return result.committed;
  });
}
