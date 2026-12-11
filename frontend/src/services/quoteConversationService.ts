import { conversationModels } from "../../../shared/conversationModels.mjs";
import type { ConversationHistoryRow, ConversationIssue, ConversationProgress, ThinkingLevel } from "../domain/conversationPresentation";
export { CONTEXT_LIMIT_MESSAGE, type ConversationIssue, type ConversationProgress, type ThinkingLevel } from "../domain/conversationPresentation";
import { acquireMutationResources, admitRecoverableMutation, membershipResources, quoteRecord, conversationRecord } from "../application/mutationAdmission";
import { invalidateQueries } from "../application/queryInvalidation";
import { accountKeyedQuery, accountQuery } from "../application/sharedQuery";
import { captureAccountScope, isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import type { ReusablePrompt, SavedPrompt } from "../domain/knowledge";
import type { TransientQuotePage, PageAttachment } from "./quotePageContext";
import type { ConversationMessage, Quote, WorkConversationRecord } from "../types";
import { DEFAULT_REQUEST_TIMEOUT_MS, requestBody, type RequestOptions } from "../utils/APIClient";
import { getApiErrorMessage, mutationResponseError, readJsonSafe } from "../utils/apiResponse";
import type { QuotePdfSource } from "../utils/quoteText";
import { restorePendingConversationAdmissions } from "./pendingConversationRequest";
import { changeGuestQuote, isGuestSession, makeGuestQuote } from "./guestActivity";

const QUOTE_CHAT_REQUEST_TIMEOUT_MS = 190_000;

// A projection subscriber cannot retroactively negate a validated receipt.
// Other queries are dirtied independently by the invalidation authority.
function publishQuoteChange(account: AccountScope) {
  try { invalidateQueries(account, "quoteContent"); }
  catch (error) { console.warn("Couldn’t refresh saved quote projections.", error); }
}

function publishConversationChange(account: AccountScope) {
  try { invalidateQueries(account, "conversationContent"); }
  catch (error) { console.warn("Couldn’t refresh conversations.", error); }
}

// Keep the request scope alive through JSON consumption, not just response headers.
async function requestConversationJson<T>(url: string, options: RequestOptions = {}) {
  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal, ...requestOptions } = options;
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const timeoutError = new Error("Conversation request timed out.");
  timeoutError.name = "TimeoutError";
  const timer = globalThis.setTimeout(() => controller.abort(timeoutError), timeoutMs);
  try {
    return await requestBody(url, { ...requestOptions, timeoutMs: 0, signal: controller.signal }, async response => ({ response, data: await readJsonSafe<T>(response) }));
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason ?? error;
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export type QuoteChatModel = string;

export interface QuoteChatModelOption {
  id: QuoteChatModel;
  provider: "gemini";
  provider_label: string;
  name: string;
  label: string;
  short_label: string;
  thinking_levels?: ThinkingLevel[];
  requires_user_key?: boolean;
}

export interface ConversationNotice {
  title: string;
  message: string;
}

export class ConversationRequestError extends Error {
  constructor(readonlyIssue: ConversationIssue) {
    super(readonlyIssue.message);
    this.issue = readonlyIssue;
  }

  readonly issue: ConversationIssue;
}

interface QuoteChatResponse {
  success?: boolean;
  error?: string;
  quote?: WorkConversationRecord | null;
  conversations?: ConversationMessage[];
  // Receipt replays can include the authoritative history without changing the legacy turn response.
  history?: ConversationMessage[];
  model?: QuoteChatModel;
  tool?: "chat";
  models?: QuoteChatModelOption[];
  default_model?: QuoteChatModel;
  request_idempotency?: boolean;
  context_progress?: boolean;
  temporary_chats?: boolean;
  notice?: ConversationNotice;
  revision?: string;
  issue?: ConversationIssue;
  contextLimit?: { requestId: string | null } | null;
}

interface QuoteSaveResponse {
  success?: boolean;
  error?: string;
  quote?: Quote;
}

export const DEFAULT_QUOTE_CHAT_MODELS: QuoteChatModelOption[] = conversationModels;

export async function fetchPersonalQuotes(workId: string, signal: AbortSignal) {
  return requestBody(`/api/works/${encodeURIComponent(workId)}/quotes`, { signal }, async res => {
    const data = await readJsonSafe<{ quotes: Quote[] }>(res);
    if (!res.ok || !Array.isArray(data?.quotes)) throw new Error(getApiErrorMessage(data, "Couldn’t load quotes."));
    return data.quotes;
  });
}

export async function importPersonalQuotes(
  workId: string, membershipId: string, quotes: { id: string; text: string; page: number; sourceAssociationId: string }[], signal: AbortSignal,
  acknowledge: () => void,
) {
  signal.throwIfAborted();
  const account = captureAccountScope();
  const release = acquireMutationResources(account, [{ domain: "quote-import", id: membershipId }, ...membershipResources(membershipId)]);
  if (!release) throw new Error("Another Library change or quotation import is in progress. Refresh to continue.");
  try {
    await requestBody(`/api/works/${encodeURIComponent(workId)}/quotes/import`, {
      method: "POST", body: JSON.stringify({ quotes }), signal: account.signal,
    }, async res => {
      const data = await readJsonSafe<{ success?: boolean; error?: string }>(res);
      if (!res.ok || data?.success !== true) throw new Error(getApiErrorMessage(data, "Couldn’t import local quotes."));
    });
    // The active batch belongs to the account. The presentation may stop
    // subsequent batches but cannot erase acknowledgement of this one.
    if (isCurrentAccountScope(account)) acknowledge();
  } finally {
    release();
    publishQuoteChange(account);
  }
}

export async function fetchQuoteChatModels(signal?: AbortSignal) {
  const { response: res, data } = await requestConversationJson<QuoteChatResponse>("/api/quote-chat/models", { signal });

  if (!res.ok || !data?.success) {
    throw new Error(
      getApiErrorMessage(data, "Couldn’t load models."),
    );
  }

  // The server advertises supported IDs; the shared local catalogue supplies
  // the credential requirement even if a stale response omits that field.
  const models = data.models?.flatMap(model => {
    const allowed = DEFAULT_QUOTE_CHAT_MODELS.find(option => option.id === model.id);
    return allowed ? [{ ...allowed, ...model, requires_user_key: allowed.requires_user_key || model.requires_user_key }] : [];
  });
  const availableModels = models?.length ? models : DEFAULT_QUOTE_CHAT_MODELS.filter(model => !model.requires_user_key);
  return {
    models: availableModels,
    supportsRequestIdempotency: data.request_idempotency === true,
    supportsContextProgress: data.context_progress === true,
    supportsTemporaryChats: data.temporary_chats === true,
    defaultModel:
      availableModels.find((model) => model.id === data.default_model)?.id ??
      availableModels[0].id,
  };
}

export const quoteChatModelsQuery = accountQuery("quoteChatModels", fetchQuoteChatModels);

export async function fetchQuoteResource(quoteId: number, signal?: AbortSignal): Promise<Quote> {
  const { response, data } = await requestConversationJson<QuoteSaveResponse>(`/api/quotes/${quoteId}`, { signal });
  if (!response.ok || !data?.success || !data.quote) throw new Error(getApiErrorMessage(data, "Couldn’t load quote."));
  return data.quote;
}

export async function fetchConversationHistory(quoteId: number, signal?: AbortSignal) {
  const { response: res, data } = await requestConversationJson<QuoteChatResponse>(`/api/conversations/${quoteId}`, { signal });

  if (!res.ok || !data?.success || !data.quote) {
    throw new Error(getApiErrorMessage(data, "Couldn’t load conversation."));
  }

  return {
    quote: data.quote,
    conversations: data.conversations || [],
    revision: data.revision,
    contextLimit: data.contextLimit ?? null,
  };
}

export type QuotePreviewKind = "pdf-excerpt" | "quote-card";

export interface QuotePreviewVariant {
  kind: QuotePreviewKind;
  style?: string;
  url: string;
  imageUrl: string;
}

export interface QuoteSharePreview {
  url: string;
  imageUrl: string;
  title: string;
  publicationTitle?: string;
  attribution?: string;
  variants?: QuotePreviewVariant[];
}

export async function requestQuoteSharePreview(quoteId: number, signal?: AbortSignal, style?: string) {
  const accountScope = captureAccountScope();
  const { response, data } = await requestConversationJson<QuoteSharePreview & { error?: string }>(
    `/api/quote-share/${quoteId}`, { method: "POST", signal, ...(style ? { body: JSON.stringify({ style }) } : {}) },
  );
  signal?.throwIfAborted();
  if (!isCurrentAccountScope(accountScope)) throw new Error("Account changed while sharing the quote.");
  if (!response.ok || !data?.url || !data.imageUrl) throw new Error(getApiErrorMessage(data, "Couldn’t prepare share link."));
  return data;
}

export function createQuotePreviewArtwork(quoteId: number, imageUrl: string, signal: AbortSignal) {
  const shortToken = new URL(imageUrl, window.location.origin).pathname.match(/^\/api\/share\/q\/([A-Za-z0-9_-]{22})\/image\.png$/)?.[1];
  if (!shortToken) throw new Error("Preview unavailable.");
  return requestBody(`/api/quote-share/${quoteId}/render`, {
    method: "POST", body: JSON.stringify({ shortToken }), signal, timeoutMs: 60_000,
  }, async response => {
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) throw new Error("Couldn’t render this preview. Try again.");
    return response.blob();
  });
}

export async function markQuoteShareCopied(quoteId: number, url: string, kind: QuotePreviewKind, accountScope: AccountScope) {
  if (!accountScope.token || !isCurrentAccountScope(accountScope)) throw new Error("Account changed while sharing the quote.");
  const link = new URL(url);
  const shortToken = /^\/q\/([A-Za-z0-9_-]{22})$/.exec(link.pathname)?.[1];
  const share = link.searchParams.get("share");
  const { response, data } = await requestConversationJson<{ success?: boolean; error?: string }>(
    `/api/quote-share/${quoteId}/copied`, { method: "POST", body: JSON.stringify(shortToken ? { shortToken, preview: kind } : { share, preview: kind, style: link.searchParams.get("style") ?? undefined }) },
  );
  if (!isCurrentAccountScope(accountScope) || !response.ok || !data?.success) {
    throw new Error(getApiErrorMessage(data, "Link copied, but the shared state couldn’t be saved."));
  }
}

export const workConversationsQuery = accountKeyedQuery("workConversations", async (workId, signal) => {
  const { response, data } = await requestConversationJson<{ conversations?: ConversationHistoryRow[]; error?: string }>(
    `/api/works/${encodeURIComponent(workId)}/conversations`, { signal },
  );
  if (!response.ok || !Array.isArray(data?.conversations)) throw new Error(getApiErrorMessage(data, "Couldn’t load conversations."));
  return data.conversations;
}, "workConversations");

export async function renameConversation(id: number, title: string, expected: string) {
  const account = captureAccountScope();
  restorePendingConversationAdmissions(account);
  const release = acquireMutationResources(account, [conversationRecord(id)]);
  if (!release) throw new Error("Another change to this conversation is in progress.");
  try {
    const { response, data } = await requestConversationJson<{ success?: boolean; title?: string; error?: string }>(`/api/conversations/${id}/title`, { method: "PUT", body: JSON.stringify({ title, expected }), signal: account.signal });
    if (!response.ok || !data?.success || !isCurrentAccountScope(account)) throw new Error(getApiErrorMessage(data, "Couldn’t rename conversation."));
    return data.title ?? title;
  } finally { release(); publishConversationChange(account); }
}

export async function clearQuoteChat(id: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const account = captureAccountScope();
  restorePendingConversationAdmissions(account);
  const release = acquireMutationResources(account, [conversationRecord(id)]);
  if (!release) throw new Error("Another change to this conversation is in progress.");
  try {
    const { response, data } = await requestConversationJson<{ success?: boolean; error?: string }>(`/api/conversations/${id}`, { method: "DELETE", signal: account.signal });
    if (!response.ok || !data?.success) throw new Error(getApiErrorMessage(data, "Couldn’t delete conversation."));
    return false;
  } finally { release(); publishConversationChange(account); }
}

export async function deleteQuoteConversation(quoteId: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const account = captureAccountScope();
  restorePendingConversationAdmissions(account);
  const release = acquireMutationResources(account, [quoteRecord(quoteId)]);
  if (!release) throw new Error("Another change to this quote is in progress.");
  try {
    if (isGuestSession()) {
      changeGuestQuote(quoteId);
      return false;
    }
    const { response: res, data } = await requestConversationJson<{ success?: boolean; error?: string; conversationRetained?: boolean }>(`/api/quotes/${quoteId}`, {
      method: "DELETE", signal: account.signal,
    });

    if (!res.ok || !data?.success) {
      throw new Error(getApiErrorMessage(data, "Couldn’t delete quote."));
    }
    return data.conversationRetained === true;
  } finally { release(); publishQuoteChange(account); }
}

// Only unresolved attempts are retained; a later intentional identical quote
// after acknowledgement receives a new identity. Never persist quote text or tokens.
const pendingQuoteCreates = new Map<string, string>();
let quoteCreationAccount: AccountScope | undefined;

export async function saveQuoteConversation(
  workId: string,
  payload: QuotePdfSource & {
    quote: string;
    pageNumber?: number | null;
    explanation?: string;
    tags?: string[];
  },
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const account = captureAccountScope();
  if (isGuestSession()) {
    const quote = makeGuestQuote(workId, payload.quote, payload.pageNumber);
    publishQuoteChange(account);
    return quote;
  }
  if (quoteCreationAccount !== account) {
    pendingQuoteCreates.clear();
    quoteCreationAccount = account;
    account.signal.addEventListener("abort", () => {
      if (quoteCreationAccount === account) { pendingQuoteCreates.clear(); quoteCreationAccount = undefined; }
    }, { once: true });
  }
  const key = JSON.stringify([workId, payload]);
  const previousRequestId = pendingQuoteCreates.get(key);
  const requestId = previousRequestId ?? crypto.randomUUID();
  const lease = admitRecoverableMutation(account, `quote-create:${requestId}`, [{ domain: "quote-creation", id: requestId }]);
  if (!lease) throw new Error("This quote is already being saved.");
  pendingQuoteCreates.set(key, requestId);
  let terminal = false;
  try {
    const { response: res, data } = await requestConversationJson<QuoteSaveResponse>(`/api/works/${encodeURIComponent(workId)}/quotes`, {
      method: "POST",
      body: JSON.stringify({ ...payload, requestId }), signal: account.signal,
    });
    if (!isCurrentAccountScope(account)) throw new Error("Account changed. Reopen the quote workspace.");
    const acknowledge = () => {
      terminal = true;
      if (quoteCreationAccount === account && pendingQuoteCreates.get(key) === requestId) pendingQuoteCreates.delete(key);
    };
    if (!res.ok || data?.success !== true || !data.quote || !Number.isSafeInteger(data.quote.id) || data.quote.id <= 0) {
      // A transport failure, invalid success body or server error is ambiguous.
      // Keep its identity for a retry; explicit rejection can start a new attempt.
      if (!previousRequestId && [400, 401, 403, 404, 422].includes(res.status)) acknowledge();
      throw new Error(getApiErrorMessage(data, "Couldn’t save quote."));
    }
    acknowledge();
    return data.quote;
  } finally {
    lease.finish(terminal);
    publishQuoteChange(account);
  }
}

export async function updateQuoteConversation(
  quoteId: number,
  payload: {
    quote: string;
    pageNumber?: number | null;
    explanation?: string | null;
    tags?: string[];
  },
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const account = captureAccountScope();
  restorePendingConversationAdmissions(account);
  const release = acquireMutationResources(account, [quoteRecord(quoteId)]);
  if (!release) throw new Error("Another change to this quote is in progress.");
  try {
    if (isGuestSession()) {
      const quote = changeGuestQuote(quoteId, payload);
      return quote;
    }
    const { response: res, data } = await requestConversationJson<QuoteSaveResponse>(`/api/quotes/${quoteId}`, {
      method: "PUT",
      body: JSON.stringify(payload), signal: account.signal,
    });

    if (!res.ok || !data?.success || !data.quote) {
      throw new Error(getApiErrorMessage(data, "Couldn’t update quote."));
    }

    return data.quote;
  } finally { release(); publishQuoteChange(account); }
}

export interface QuoteChatRequest extends QuotePdfSource {
  standalone?: boolean;
  quoteId?: number | null;
  quote?: string;
  pageNumber?: number | null;
  tags?: string[];
  message: string;
  quotedTexts?: string[];
  pageAttachments?: PageAttachment[];
  selectedTools?: import("../domain/knowledge").SelectedConversationTool[];
  temporaryHistory?: ConversationMessage[];
  tool: "chat";
  model: QuoteChatModel;
  thinkingLevel?: ThinkingLevel;
  replaceLatestTurn?: boolean;
  expectedRevision?: string;
  requestId?: string;
}

// Poll only while a saved, receipt-capable request is in flight. No Gemini
// credential is needed to read the account-scoped ephemeral stage.
function observeConversationProgress(requestId: string, signal: AbortSignal | undefined, onProgress: (stage: ConversationProgress) => void) {
  const scope = new AbortController();
  const accountScope = captureAccountScope();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    scope.abort();
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    accountScope.signal.removeEventListener("abort", stop);
  };
  const poll = async () => {
    if (scope.signal.aborted || !isCurrentAccountScope(accountScope)) return stop();
    try {
      const { response, data } = await requestConversationJson<{ stage: ConversationProgress | null }>(
        `/api/quote-chat/progress/${encodeURIComponent(requestId)}`, { signal: scope.signal, timeoutMs: 2500, cache: "no-store" });
      if (scope.signal.aborted || !isCurrentAccountScope(accountScope)) return stop();
      if (response.status === 404 || response.status === 401 || response.status === 403) return stop();
      if (response.ok && (data?.stage === "compacting" || data?.stage === "responding")) onProgress(data.stage);
    } catch {
      // Progress is supplementary; it never controls delivery of the reply.
    }
    if (!scope.signal.aborted) timer = setTimeout(poll, 1000);
  };
  if (signal?.aborted || !isCurrentAccountScope(accountScope)) stop();
  else {
    signal?.addEventListener("abort", stop, { once: true });
    accountScope.signal.addEventListener("abort", stop, { once: true });
    timer = setTimeout(poll, 400);
  }
  return stop;
}

export async function sendQuoteChatMessage(
  workId: string,
  payload: QuoteChatRequest,
  signal?: AbortSignal,
  credentialHeaders?: HeadersInit,
  onProgress?: (stage: ConversationProgress) => void,
  pages?: TransientQuotePage[],
) {
  const account = captureAccountScope();
  const stopProgress = onProgress && payload.requestId && payload.quoteId && !payload.temporaryHistory
    ? observeConversationProgress(payload.requestId, signal, onProgress) : undefined;
  let res: Response;
  let data: QuoteChatResponse | null;
  try {
    const operationBody = JSON.stringify(payload);
    const enrichedBody = pages?.length ? JSON.stringify({ ...payload, transientQuotePages: pages }) : operationBody;
    const body = enrichedBody === operationBody || new Blob([enrichedBody]).size < 4 * 1024 * 1024 ? enrichedBody : operationBody;
    ({ response: res, data } = await requestConversationJson<QuoteChatResponse>(
      `/api/works/${encodeURIComponent(workId)}/conversations/chat`, {
        method: "POST",
        ...(credentialHeaders ? { headers: credentialHeaders, redirect: "error" as const } : {}),
        body,
        timeoutMs: QUOTE_CHAT_REQUEST_TIMEOUT_MS,
        signal,
      },
    ));
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ConversationRequestError({
      message: !payload.temporaryHistory && !payload.quoteId && !payload.requestId
        ? "Connection lost. Check conversation history before sending again."
        : error instanceof Error && error.name === "TimeoutError"
          ? "Reply timed out. Try again or shorten the question."
          : "Couldn’t reach the conversation service. Check your connection and try again.",
      retryable: Boolean(payload.temporaryHistory || payload.requestId || (payload.quoteId && payload.expectedRevision)),
    });
  } finally {
    stopProgress?.();
  }

  // Older pending requests without an attached quote may have committed before
  // the upgrade. Accept their existing receipt, or a new non-persistent result.
  const legacyQuoteFreeRequest = !payload.standalone && !payload.quoteId && !payload.quote?.trim() && !payload.quotedTexts?.length;
  const validQuote = data?.quote && Number.isSafeInteger(data.quote.id) && data.quote.id > 0 && (!payload.quoteId || data.quote.id === payload.quoteId);
  if (!res.ok || data?.success !== true || !Array.isArray(data.conversations) ||
      (payload.temporaryHistory ? data.quote !== null : !validQuote && !(legacyQuoteFreeRequest && data.quote === null)) ||
      (payload.requestId && data.quote && (typeof data.revision !== "string" || !data.revision))) {
    throw new ConversationRequestError(data?.issue ?? {
      message: getApiErrorMessage(data, !payload.temporaryHistory && !payload.quoteId && !payload.requestId && (res.ok || res.status >= 500)
        ? "Couldn’t confirm whether the conversation was saved. Check conversation history before sending again."
        : "Couldn’t send message. Try again."),
      retryable: res.status === 429 || ((res.ok || res.status >= 500) && Boolean(payload.temporaryHistory || payload.requestId || (payload.quoteId && payload.expectedRevision))),
      conflict: res.status === 409 && Boolean(payload.quoteId),
    });
  }

  if (data.quote && isCurrentAccountScope(account)) publishConversationChange(account);
  return {
    quote: data.quote ?? null,
    conversations: data.conversations || [],
    history: data.history,
    model: data.model || payload.model,
    notice: data.notice,
    revision: data.revision,
    contextLimit: data.contextLimit ?? null,
    tool: data.tool || payload.tool,
  };
}

export async function fetchSavedTools(signal: AbortSignal) {
  const { response, data } = await requestConversationJson<{ prompts?: SavedPrompt[] }>("/api/quote-chat/prompts", { signal });
  if (!response.ok || !Array.isArray(data?.prompts)) {
    throw new Error(getApiErrorMessage(data, "Couldn’t load saved tools."));
  }
  return data.prompts;
}

export const savedToolsQuery = accountQuery("savedTools", fetchSavedTools);

export async function checkConversationReceipt(requestId: string, signal: AbortSignal) {
  const { response, data } = await requestConversationJson<{ requestId?: string; state?: "committed" | "rejected" | "unconfirmed"; quoteId?: number }>(
    `/api/quote-chat/receipts/${encodeURIComponent(requestId)}`, { signal },
  );
  if (!response.ok || data?.requestId !== requestId || !data.state) throw new Error("Couldn’t check the conversation receipt.");
  return data;
}

export async function saveConversationTool(tool: ReusablePrompt, signal: AbortSignal, expected?: SavedPrompt, sourcePrompt?: string) {
  const { response, data } = await requestConversationJson<{ success?: boolean; prompt?: SavedPrompt }>(
    expected ? `/api/quote-chat/prompts/${expected.id}` : "/api/quote-chat/prompts", {
      method: expected ? "PUT" : "POST", signal,
      body: JSON.stringify({ ...tool, source_prompt: sourcePrompt, expected }),
    });
  if (!response.ok || data?.success !== true || !data.prompt || !Number.isSafeInteger(data.prompt.id) || typeof data.prompt.title !== "string" || typeof data.prompt.prompt !== "string") {
    // Keep create conflicts conservative until create recovery has its own contract.
    throw mutationResponseError(response, data, "Couldn’t save tool.", expected ? [400, 404, 409] : [400]);
  }
  return data.prompt;
}

export async function deleteConversationTool(tool: SavedPrompt, signal: AbortSignal) {
  const { response, data } = await requestConversationJson<{ success?: boolean }>(`/api/quote-chat/prompts/${tool.id}`, {
    method: "DELETE", signal, body: JSON.stringify({ expected: tool }),
  });
  if (!response.ok || data?.success !== true) {
    throw mutationResponseError(response, data, "Couldn’t remove tool.", [400, 404, 409]);
  }
}
