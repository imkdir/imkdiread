import { useSyncExternalStore } from "react";
import { DEFAULT_QUOTE_CHAT_MODELS, type QuoteChatModel } from "./quoteConversationService";
import { request, resolveApiUrl } from "../utils/APIClient";

const changed = "plato-conversation-preferences-changed";
const defaultModel = DEFAULT_QUOTE_CHAT_MODELS[0].id;
const modelKey = (accountId?: string) => `plato.conversation-model.${accountId ?? "guest"}`;
const apiKeyStorage = (accountId: string) => `plato.gemini-api-key.${accountId}`;

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", listener);
  };
}

export function useDefaultConversationModel(accountId?: string): QuoteChatModel {
  return useSyncExternalStore(subscribe, () => {
    try {
      const saved = localStorage.getItem(modelKey(accountId));
      return DEFAULT_QUOTE_CHAT_MODELS.find(model => model.id === saved)?.id ?? defaultModel;
    } catch { return defaultModel; }
  });
}

export function setDefaultConversationModel(accountId: string | undefined, model: QuoteChatModel) {
  if (!DEFAULT_QUOTE_CHAT_MODELS.some(option => option.id === model)) return;
  localStorage.setItem(modelKey(accountId), model);
  window.dispatchEvent(new Event(changed));
}

export function readGeminiKey(accountId?: string): string | null {
  return accountId ? localStorage.getItem(apiKeyStorage(accountId)) : null;
}

export function storeGeminiKey(accountId: string, key: string | null) {
  if (key) localStorage.setItem(apiKeyStorage(accountId), key);
  else localStorage.removeItem(apiKeyStorage(accountId));
  window.dispatchEvent(new Event(changed));
}

export function geminiKeyHeaders(url: string, key: string): HeadersInit {
  const endpoint = new URL(resolveApiUrl(url), window.location.href);
  if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))) {
    throw new Error("A secure connection is required to use your Gemini API key.");
  }
  return { "X-Gemini-Api-Key": key };
}

export async function validateGeminiKey(key: string, signal: AbortSignal) {
  const url = "/api/quote-chat/validate-key";
  const response = await request(url, { method: "POST", headers: geminiKeyHeaders(url, key), redirect: "error", signal, timeoutMs: 15000 });
  if (response.ok) return;
  const messages: Record<number, string> = {
    400: "Check your Google Gemini API key.",
    422: "Google rejected this key or project. Check the key, billing, region and project verification in Google AI Studio.",
    429: "Your Google AI Studio project has reached its request limit. Try again later.",
  };
  throw new Error(messages[response.status] ?? "Couldn’t validate the key. Try again later.");
}
