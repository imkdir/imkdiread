import { useSyncExternalStore } from "react";
import {
  hasGeminiKey,
  readDefaultConversationModel,
  subscribeConversationPreferences,
} from "../services/conversationPreferences";
import type { QuoteChatModel } from "../services/quoteConversationService";

export function useHasGeminiKey(accountId?: string): boolean {
  return useSyncExternalStore(subscribeConversationPreferences, () => hasGeminiKey(accountId));
}

export function useDefaultConversationModel(accountId?: string): QuoteChatModel {
  return useSyncExternalStore(subscribeConversationPreferences, () => readDefaultConversationModel(accountId));
}
