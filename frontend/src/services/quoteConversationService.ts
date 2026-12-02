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

interface QuoteChatResponse {
  success?: boolean;
  error?: string;
  quote?: Quote;
  conversations?: ConversationMessage[];
  model?: QuoteChatModel;
  tool?: QuoteChatTool;
  models?: QuoteChatModelOption[];
  default_model?: QuoteChatModel;
}

interface QuoteSaveResponse {
  success?: boolean;
  error?: string;
  quote?: Quote;
}

export const DEFAULT_QUOTE_CHAT_MODELS: QuoteChatModelOption[] = [
  {
    id: "gemini:gemini-3.5-flash-lite",
    provider: "gemini",
    provider_label: "Gemini",
    name: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite",
    short_label: "Flash-Lite",
    thinking_levels: ["minimal", "low", "medium", "high"],
  },
  {
    id: "gemini:gemini-3.8-flash",
    provider: "gemini",
    provider_label: "Gemini",
    name: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    short_label: "Flash",
    thinking_levels: ["low", "medium", "high"],
  },
];

export async function fetchQuoteChatModels() {
  const res = await request("/api/quote-chat/models");
  const data = await readJsonSafe<QuoteChatResponse>(res);

  if (!res.ok || !data?.success) {
    throw new Error(
      getApiErrorMessage(data, "Failed to load quote chat models."),
    );
  }

  const models = data.models?.filter((model) => model.provider === "gemini");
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
  const res = await request(
    `/api/works/${encodeURIComponent(workId)}/quotes/chat`,
    {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: QUOTE_CHAT_REQUEST_TIMEOUT_MS,
    },
  );
  const data = await readJsonSafe<QuoteChatResponse>(res);

  if (!res.ok || !data?.success || !data.quote) {
    throw new Error(getApiErrorMessage(data, "Failed to send quote chat."));
  }

  return {
    quote: data.quote,
    conversations: data.conversations || [],
    model: data.model || payload.model,
    tool: data.tool || payload.tool,
  };
}
