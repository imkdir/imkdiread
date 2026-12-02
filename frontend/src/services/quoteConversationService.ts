import type { ConversationMessage, Quote } from "../types";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

import { changeGuestQuote, isGuestSession, makeGuestQuote } from "./guestActivity";

const QUOTE_CHAT_REQUEST_TIMEOUT_MS = 190_000;

export type QuoteChatTool = "chat" | "analyze" | "translate";
export type QuoteChatModel = string;
export type ThinkingLevel = "minimal" | "low" | "medium" | "high" | "xhigh";

export interface QuoteChatModelOption {
  id: QuoteChatModel;
  provider: "gemini";
  provider_label: string;
  name: string;
  label: string;
  short_label: string;
  thinking_levels?: ThinkingLevel[];
}

export interface ConversationNotice {
  title: string;
  message: string;
}

export interface ConversationIssue {
  message: string;
  retryable: boolean;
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
  quote?: Quote;
  conversations?: ConversationMessage[];
  model?: QuoteChatModel;
  tool?: QuoteChatTool;
  models?: QuoteChatModelOption[];
  default_model?: QuoteChatModel;
  notice?: ConversationNotice;
  issue?: ConversationIssue;
}

interface QuoteSaveResponse {
  success?: boolean;
  error?: string;
  quote?: Quote;
}

const flashThinking: ThinkingLevel[] = ["low", "medium", "high"];
const liteThinking: ThinkingLevel[] = ["minimal", ...flashThinking];
const defaultModels: [name: string, label: string, thinking: ThinkingLevel[]][] = [
  ["gemini-3.5-flash-lite", "3.5 Flash-Lite", liteThinking],
  ["gemini-3.1-flash-lite", "3.1 Flash-Lite", liteThinking],
  ["gemini-3.6-flash", "3.6 Flash", liteThinking],
  ["gemini-3.8-flash", "3.8 Flash", flashThinking],
];
export const DEFAULT_QUOTE_CHAT_MODELS: QuoteChatModelOption[] = defaultModels.map(([name, short_label, thinking_levels]) => ({
  id: "gemini:" + name, name, provider: "gemini", provider_label: "Gemini",
  short_label, label: "Gemini " + short_label, thinking_levels,
}));

export async function fetchPersonalQuotes(workId: string, signal: AbortSignal) {
  const res = await request(`/api/works/${encodeURIComponent(workId)}/quotes`, { signal });
  const data = await readJsonSafe<{ quotes: Quote[] }>(res);
  if (!res.ok || !data?.quotes) throw new Error(getApiErrorMessage(data, "Couldn’t load quotes."));
  return data.quotes;
}

export async function importPersonalQuotes(
  workId: string, quotes: { id: string; text: string; page: number }[], signal: AbortSignal,
) {
  const res = await request(`/api/works/${encodeURIComponent(workId)}/quotes/import`, {
    method: "POST", body: JSON.stringify({ quotes }), signal,
  });
  if (!res.ok) throw new Error(getApiErrorMessage(await readJsonSafe(res), "Couldn’t import your local quotes."));
}

export async function fetchQuoteChatModels() {
  const res = await request("/api/quote-chat/models");
  const data = await readJsonSafe<QuoteChatResponse>(res);

  if (!res.ok || !data?.success) {
    throw new Error(
      getApiErrorMessage(data, "Failed to load quote chat models."),
    );
  }

  const models = data.models?.filter((model) => DEFAULT_QUOTE_CHAT_MODELS.some((allowed) => allowed.id === model.id));
  const availableModels = models?.length ? models : DEFAULT_QUOTE_CHAT_MODELS;
  return {
    models: availableModels,
    defaultModel:
      availableModels.find((model) => model.id === data.default_model)?.id ??
      availableModels[0].id,
  };
}

export async function fetchQuoteChat(quoteId: number) {
  const res = await request(`/api/quotes/${quoteId}/chat`);
  const data = await readJsonSafe<QuoteChatResponse>(res);

  if (!res.ok || !data?.success || !data.quote) {
    throw new Error(getApiErrorMessage(data, "Failed to load quote chat."));
  }

  return {
    quote: data.quote,
    conversations: data.conversations || [],
  };
}

export async function clearQuoteChat(quoteId: number) {
  const res = await request(`/api/quotes/${quoteId}/chat`, {
    method: "DELETE",
  });
  const data = await readJsonSafe<QuoteChatResponse>(res);

  if (!res.ok || !data?.success) {
    throw new Error(getApiErrorMessage(data, "Failed to clear quote chat."));
  }
}

export async function deleteQuoteConversation(quoteId: number) {
  if (isGuestSession()) {
    changeGuestQuote(quoteId);
    return;
  }
  const res = await request(`/api/quotes/${quoteId}`, {
    method: "DELETE",
  });
  const data = await readJsonSafe<QuoteChatResponse>(res);

  if (!res.ok || !data?.success) {
    throw new Error(getApiErrorMessage(data, "Failed to delete quote."));
  }
}

export async function saveQuoteConversation(
  workId: string,
  payload: {
    quote: string;
    pageNumber?: number | null;
    explanation?: string;
    tags?: string[];
  },
) {
  if (isGuestSession()) {
    return makeGuestQuote(workId, payload.quote, payload.pageNumber);
  }
  const res = await request(`/api/works/${encodeURIComponent(workId)}/quotes`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  const data = await readJsonSafe<QuoteSaveResponse>(res);

  if (!res.ok || !data?.success || !data.quote) {
    throw new Error(getApiErrorMessage(data, "Failed to save conversation."));
  }

  return data.quote;
}

export async function updateQuoteConversation(
  quoteId: number,
  payload: {
    quote: string;
    pageNumber?: number | null;
    explanation?: string | null;
    tags?: string[];
  },
) {
  if (isGuestSession()) {
    return changeGuestQuote(quoteId, payload);
  }
  const res = await request(`/api/quotes/${quoteId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  const data = await readJsonSafe<QuoteSaveResponse>(res);

  if (!res.ok || !data?.success || !data.quote) {
    throw new Error(getApiErrorMessage(data, "Failed to update conversation."));
  }

  return data.quote;
}

export async function sendQuoteChatMessage(
  workId: string,
  payload: {
    quoteId?: number | null;
    quote?: string;
    pageNumber?: number | null;
    tags?: string[];
    message: string;
    quotedTexts?: string[];
    tool: QuoteChatTool;
    model: QuoteChatModel;
    thinkingLevel?: ThinkingLevel;
    targetLanguage?: string;
    replaceLatestTurn?: boolean;
  },
) {
  let res: Response;
  try {
    res = await request(`/api/works/${encodeURIComponent(workId)}/quotes/chat`, {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: QUOTE_CHAT_REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    throw new ConversationRequestError({
      message: error instanceof Error && error.name === "TimeoutError"
        ? "The reply took too long. Try again or narrow the question."
        : "Plato couldn’t reach the conversation service. Check your connection and try again.",
      retryable: true,
    });
  }
  const data = await readJsonSafe<QuoteChatResponse>(res);

  if (!res.ok || !data?.success || !data.quote) {
    throw new ConversationRequestError(data?.issue ?? {
      message: getApiErrorMessage(data, "Plato couldn’t send the message. Try again."),
      retryable: res.status === 429 || res.status >= 500,
    });
  }

  return {
    quote: data.quote,
    conversations: data.conversations || [],
    model: data.model || payload.model,
    notice: data.notice,
    tool: data.tool || payload.tool,
  };
}
