import { useSyncExternalStore } from "react";
import {
  hasGeminiKey,
  defaultConversationModelForBrowser,
  subscribeConversationPreferences,
} from "../services/conversationPreferences";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import type { QuoteChatModel } from "../services/quoteConversationService";

export function useHasGeminiKey(accountId?: string): boolean {
  return useSyncExternalStore(subscribeConversationPreferences, () => hasGeminiKey(accountId));
}

export function useDefaultConversationModel(accountId?: string): QuoteChatModel {
  const { snapshot } = usePersonalLibrary();
  const usingUserKey = useHasGeminiKey(accountId);
  return defaultConversationModelForBrowser(snapshot.preferences.defaultConversationModel, usingUserKey);
}
