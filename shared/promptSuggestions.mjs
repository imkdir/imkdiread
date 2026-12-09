const TOOL_FENCE = "plato-prompt";

function readTool(value, recoverJson) {
  try {
    const object = JSON.parse(value);
    if (!object || typeof object !== "object" || Array.isArray(object)) return null;
    const { title, brief, prompt } = object;
    if (typeof title !== "string" || !title.trim() || title.length > 100 ||
        typeof prompt !== "string" || !prompt.trim() || prompt.length > 8000) return null;
    // Explicit protocol blocks retain legacy compatibility. An ordinary JSON
    // fence is a tool only when it supplies the complete, exclusive schema.
    if (recoverJson && (Object.keys(object).length !== 3 ||
        !Object.hasOwn(object, "title") || !Object.hasOwn(object, "brief") ||
        !Object.hasOwn(object, "prompt") || typeof brief !== "string" ||
        !brief.trim() || brief.trim().length > 400)) return null;
    return { title: title.trim(), brief: typeof brief === "string" ? brief.trim().slice(0, 400) : undefined, prompt: prompt.trim() };
  } catch {
    return null;
  }
}

/** Identify complete tool fences without scanning inside other code blocks. */
export function scanPromptSuggestions(content) {
  const lines = content.split("\n");
  const blocks = [];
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
    const start = index++;
    while (index < lines.length && !close.test(lines[index].trim())) index++;
    if (index === lines.length) break;
    const recovered = info.trim().toLowerCase() === "json";
    const tool = info.trim() === TOOL_FENCE || recovered
      ? readTool(lines.slice(start + 1, index).join("\n"), recovered) : null;
    if (tool) blocks.push({ start, end: index + 1, sectionStart: separator >= 0 ? separator : start, recovered, tool });
    // An intervening ordinary code block cannot belong to a later tool's
    // optional introductory prose; never remove that block in deduplication.
    separator = -1;
  }
  return { lines, blocks };
}

/** Keep original prose, JSON formatting and line endings; change only the label. */
export function normalizePromptSuggestions(content) {
  const { lines, blocks } = scanPromptSuggestions(content);
  if (!blocks.some(block => block.recovered)) return content;
  for (const block of blocks) {
    if (block.recovered) lines[block.start] = lines[block.start].replace(/^([ \t]*[~`]{3,}[ \t]*)json([ \t]*\r?)$/i, `$1${TOOL_FENCE}$2`);
  }
  return lines.join("\n");
}

/** Ignore only validated tool payloads, not ordinary JSON/code or prose. */
export function stripPromptSuggestionPayloads(content) {
  const { lines, blocks } = scanPromptSuggestions(content);
  if (!blocks.length) return content;
  const prose = [];
  let start = 0;
  for (const block of blocks) {
    prose.push(...lines.slice(start, block.start));
    start = block.end;
  }
  prose.push(...lines.slice(start));
  return prose.join("\n");
}
