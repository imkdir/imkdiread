export type ThinkingLevel = "minimal" | "low" | "medium" | "high";

export interface ConversationIssue {
  message: string;
  retryable: boolean;
  conflict?: boolean;
  code?: "context_limit" | "receipt_superseded";
}

export const CONTEXT_LIMIT_MESSAGE = "This conversation exceeds Gemini’s context limit. Start a new chat, or try a shorter message with fewer passages.";

export type ConversationProgress = "responding" | "compacting";

// A feature-owned quotation handoff. IDs acknowledge draft adoption, not server commitment.
export interface QueuedConversationQuote {
  id: number;
  text: string;
}

/** Work-scoped history projection; creation time, never last-message time. */
export interface ConversationHistoryRow { id: number; title: string; created_at: string | null }
