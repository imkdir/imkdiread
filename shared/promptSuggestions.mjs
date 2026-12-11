const TOOL_FENCE = "plato-prompt";

function parseToolJson(value) {
  try { return { object: JSON.parse(value), repaired: false }; } catch {
    // Recover trailing commas outside JSON strings. Never interpret code.
    const cleaned = value.replace(/^\uFEFF/, "").replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/gs,
      token => token === "," ? "" : token);
    if (cleaned === value) return null;
    try { return { object: JSON.parse(cleaned), repaired: true }; } catch { return null; }
  }
}

function readTool(object, recoverJson) {
  if (!object || typeof object !== "object" || Array.isArray(object)) return null;
  const { title, brief, prompt } = object;
  if (typeof title !== "string" || !title.trim() || title.length > 100 ||
      typeof prompt !== "string" || !prompt.trim() || prompt.length > 8000) return null;
  // Ordinary JSON is a tool only when it supplies the complete, exclusive schema.
  if (recoverJson && (Object.keys(object).length !== 3 ||
      typeof brief !== "string" || !brief.trim() || brief.trim().length > 400)) return null;
  return { title: title.trim(), brief: typeof brief === "string" ? brief.trim().slice(0, 400) : undefined, prompt: prompt.trim() };
}

/** Identify complete tool fences without scanning inside other code blocks. */
export function scanPromptSuggestions(content) {
  const lines = content.split("\n");
  const blocks = [];
  const rejected = [];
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
    const language = info.trim().toLowerCase();
    const explicit = language === TOOL_FENCE;
    const recovered = language === "json" || !language;
    const body = lines.slice(start + 1, index).join("\n");
    const orphan = index === lines.length;
    const parsed = explicit || recovered ? parseToolJson(body) : null;
    const looksLikeTool = recovered && separator >= 0 && /^\s*\{/.test(body) && /"title"\s*:/.test(body) && /"prompt"\s*:/.test(body)
      && (!parsed || (parsed.object && Object.keys(parsed.object).every(field => ["title", "brief", "prompt"].includes(field))));
    const tool = readTool(parsed?.object, !explicit && !looksLikeTool);
    if (tool) blocks.push({ start, end: Math.min(index + 1, lines.length), sectionStart: separator >= 0 ? separator : start,
      recovered: info.trim() !== TOOL_FENCE || orphan || parsed?.repaired === true, tool });
    else if (explicit || looksLikeTool) {
      const onlySeparator = separator >= 0 && lines.slice(separator + 1, start).every(part => !part.trim());
      rejected.push({ start: onlySeparator ? separator : start, end: Math.min(index + 1, lines.length) });
    }
    // An intervening ordinary code block cannot belong to a later tool's
    // optional introductory prose; never remove that block in deduplication.
    separator = -1;
  }
  return { lines, blocks, rejected };
}

/** Preserve prose and ordinary code. Canonicalize recovered tools and remove broken tool payloads. */
export function normalizePromptSuggestions(content) {
  const { lines, blocks, rejected } = scanPromptSuggestions(content);
  const edits = [
    ...blocks.filter(block => block.recovered).map(({ start, end, tool }) => ({
      start, end, lines: ["```plato-prompt", JSON.stringify(tool), "```"],
    })),
    ...rejected.map(({ start, end }) => ({ start, end, lines: [] })),
  ].sort((left, right) => right.start - left.start);
  if (!edits.length) return content;
  for (const edit of edits) lines.splice(edit.start, edit.end - edit.start, ...edit.lines);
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
