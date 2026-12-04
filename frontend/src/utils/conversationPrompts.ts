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

function readTool(value: string): ReusablePrompt | undefined {
  try {
    const { title, brief, prompt } = JSON.parse(value);
    if (typeof title !== "string" || typeof prompt !== "string" ||
        !title.trim() || title.length > 100 || !prompt.trim() || prompt.length > 8000) return;
    return { title: title.trim(), brief: typeof brief === "string" ? brief.trim().slice(0, 400) : undefined, prompt: prompt.trim() };
  } catch {
    return;
  }
}

export function splitPromptSuggestions(content: string): ReplyPart[] {
  const parts: ReplyPart[] = [];
  const addText = (text: string) => {
    if (text.trim()) parts.push({ text: text.trim() });
  };
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let start = 0;
  let separator = -1;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) {
      if (/^(?:\*{3}|\\\*\\\*\\\*)$/.test(line)) separator = index;
      continue;
    }
    const [, marker, info] = fence;
    const close = new RegExp("^" + marker[0] + "{" + marker.length + ",}$");
    const fenceStart = index++;
    // Skip the entire fence so markers in code stay literal.
    while (index < lines.length && !close.test(lines[index].trim())) index++;
    if (index === lines.length || info.trim() !== "plato-prompt") continue;
    const tool = readTool(lines.slice(fenceStart + 1, index).join("\n"));
    if (!tool) continue;
    addText(lines.slice(start, separator >= 0 ? separator : fenceStart).join("\n"));
    parts.push({
      text: separator >= 0 ? lines.slice(separator + 1, fenceStart).join("\n").trim() : "",
      tool,
    });
    start = index + 1;
    separator = -1;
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
