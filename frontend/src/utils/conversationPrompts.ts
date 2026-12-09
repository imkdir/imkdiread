import { scanPromptSuggestions } from "../../../shared/promptSuggestions.mjs";

export interface SelectedConversationTool {
  title: string;
  prompt: string;
  /** UTF-16 offset within the submitted instruction. Legacy tools omit it. */
  offset?: number;
}

export function stripSelectedToolsFromMessage(content: string): string {
  const raw = String(content || "");
  return raw.replace(/(?:^|\r?\n\r?\n)Selected tool: [^\r\n]+\r?\n[\s\S]*$/, "").trim();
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

type ReplyPart =
  | { text: string; tool?: undefined }
  | { text: string; tool: ReusablePrompt };

export function splitPromptSuggestions(content: string): ReplyPart[] {
  const parts: ReplyPart[] = [];
  const addText = (text: string) => {
    if (text.trim()) parts.push({ text: text.trim() });
  };
  const { lines, blocks } = scanPromptSuggestions(content);
  let start = 0;
  for (const block of blocks) {
    addText(lines.slice(start, block.sectionStart).join("\n"));
    parts.push({
      text: block.sectionStart < block.start ? lines.slice(block.sectionStart + 1, block.start).join("\n").trim() : "",
      tool: block.tool,
    });
    start = block.end;
  }
  addText(lines.slice(start).join("\n"));
  return parts;
}

export function messageParts(content: string, tools: readonly SelectedConversationTool[]) {
  const text = tools.some(tool => tool.offset !== undefined) ? content : stripSelectedToolsFromMessage(content);
  const parts: (string | SelectedConversationTool)[] = [];
  let cursor = 0;
  for (const tool of tools) {
    const offset = Math.max(cursor, Math.min(text.length, tool.offset ?? text.length));
    if (offset > cursor) parts.push(text.slice(cursor, offset));
    parts.push(tool);
    cursor = offset;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}
