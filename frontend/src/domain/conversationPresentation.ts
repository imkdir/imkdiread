export type ThinkingLevel = "minimal" | "low" | "medium" | "high";

export interface ConversationIssue {
  message: string;
  retryable: boolean;
  conflict?: boolean;
  code?: "context_limit" | "receipt_superseded";
}

export const CONTEXT_LIMIT_MESSAGE = "This conversation exceeds Gemini’s context limit. Start a new chat, or try a shorter message with fewer passages.";

export type ConversationProgress = "responding" | "compacting";
