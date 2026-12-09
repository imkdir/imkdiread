export interface SelectedConversationTool {
  title: string;
  prompt: string;
  /** UTF-16 offset within the submitted instruction. Legacy tools omit it. */
  offset?: number;
}

export interface ReusablePrompt {
  title: string;
  brief?: string | null;
  prompt: string;
}

export interface SavedPrompt extends ReusablePrompt {
  id: number;
  source_prompt?: string | null;
}
