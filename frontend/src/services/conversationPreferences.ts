import { eligibleConversationModels } from "../../../shared/conversationModels.mjs";
import { useSyncExternalStore } from "react";
import { DEFAULT_QUOTE_CHAT_MODELS, type QuoteChatModel } from "./quoteConversationService";
import { requestBody, resolveApiUrl } from "../utils/APIClient";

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

function hasGeminiKey(accountId?: string): boolean {
  try { return Boolean(readGeminiKey(accountId)); } catch { return false; }
}

export function useHasGeminiKey(accountId?: string): boolean {
  return useSyncExternalStore(subscribe, () => hasGeminiKey(accountId));
}

export function useDefaultConversationModel(accountId?: string): QuoteChatModel {
  return useSyncExternalStore(subscribe, () => {
    try {
      const saved = localStorage.getItem(modelKey(accountId));
      return eligibleConversationModels(DEFAULT_QUOTE_CHAT_MODELS, hasGeminiKey(accountId)).find(model => model.id === saved)?.id ?? defaultModel;
    } catch { return defaultModel; }
  });
}

export function setDefaultConversationModel(accountId: string | undefined, model: QuoteChatModel) {
  if (!eligibleConversationModels(DEFAULT_QUOTE_CHAT_MODELS, hasGeminiKey(accountId)).some(option => option.id === model)) return;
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
  await requestBody(url, { method: "POST", headers: geminiKeyHeaders(url, key), redirect: "error", signal, timeoutMs: 15000 }, async response => {
    const body = await response.json().catch(() => null);
    if (response.ok && body?.success === true) return;
    if (response.ok) throw new Error("The conversation server returned an unexpected validation response. Check the backend deployment.");
    const messages: Record<string, string> = {
      key_missing: "The API key did not reach Plato’s server. Check the server’s request forwarding configuration.",
      key_format: "Check for extra spaces, invalid header characters or an unusually long key.",
      key_rejected: "Google rejected this API key. Check or recreate it in Google AI Studio.",
      verification: "Verify your project in Google AI Studio, then try again.",
      region: "Google rejected the request from Plato’s server region. Check Gemini API regional availability.",
      billing: "Google reports a billing or free-tier restriction for this project. Check Google AI Studio.",
      project_access: "Google denied access. Check the key, API restrictions and project permissions in Google AI Studio.",
      quota: "Your Google AI Studio project has reached its request limit. Try again later.",
      provider_unavailable: "Plato couldn’t validate the key with Google. Try again later.",
    };
    const fallback: Record<number, string> = {
      400: "Plato could not read the key. Check its format or update the conversation server.",
      401: "Sign in again to save your key.",
      403: "Your session or server rejected the request. Sign in again or contact the server administrator.",
      404: "The conversation server does not support key validation yet. Update the backend.",
      422: messages.project_access,
      429: messages.quota,
    };
    const code = typeof body?.code === "string" ? body.code : "";
    throw new Error(Object.hasOwn(messages, code) ? messages[code] : fallback[response.status] ?? "Couldn’t validate the key. Try again later.");
  });
}
