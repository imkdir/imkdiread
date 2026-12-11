export interface PromptSuggestion {
  title: string;
  brief?: string;
  prompt: string;
}
export interface PromptSuggestionBlock {
  start: number;
  end: number;
  sectionStart: number;
  recovered: boolean;
  tool: PromptSuggestion;
}
export function scanPromptSuggestions(content: string): { lines: string[]; blocks: PromptSuggestionBlock[]; rejected: { start: number; end: number }[] };
export function normalizePromptSuggestions(content: string): string;
export function stripPromptSuggestionPayloads(content: string): string;
