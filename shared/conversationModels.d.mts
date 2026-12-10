export type ConversationThinkingLevel = "minimal" | "low" | "medium" | "high";
export interface ConversationModelOption {
  id: string;
  provider: "gemini";
  provider_label: string;
  name: string;
  label: string;
  short_label: string;
  thinking_levels: ConversationThinkingLevel[];
  requires_user_key: boolean;
}
export const FAST_MODEL: "gemini-3.5-flash-lite";
export const REASONING_MODEL: "gemini-3.8-flash";
export const conversationModels: ConversationModelOption[];
export function eligibleConversationModels<T extends { requires_user_key?: boolean }>(models: readonly T[], usingUserKey: boolean): T[];
