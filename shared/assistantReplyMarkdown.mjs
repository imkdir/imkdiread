import { scanPromptSuggestions } from "./promptSuggestions.mjs";

// Remove HTML presentation markup from assistant prose. Code and explicit
// source citations stay literal. React still renders everything as text.
const proseToken = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|\[(?:\\.|[^\]\\\n])*\]\(quote:[^\s)]+\)|<!--[\s\S]*?-->|<!doctype\b[^<>]*>|<(script|style|template|iframe|object)\b(?=[\s>])(?:[^<>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\2\s*>|<\/?([a-z][\w:-]*)(?=[\s>]|\/>)(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;

function cleanProse(prose) {
  return prose.replace(proseToken, (token, code, _rawElement, tag) => {
    if (code || token.startsWith("[")) return token;
    if (tag?.toLowerCase() === "br") return "\n";
    if (tag && /^<\/(?:p|div|li|h[1-6]|tr|section|blockquote)\b/i.test(token)) return "\n";
    return "";
  });
}

export function stripAssistantHtml(markdown) {
  if (!markdown.includes("<")) return markdown;
  const { lines, blocks } = scanPromptSuggestions(markdown);
  for (const { start, tool } of blocks) {
    let index = start - 1;
    while (index >= 0 && /^(?:\s*|\s*\*{3}\s*)$/.test(lines[index])) index--;
    // Some replies emit a second title as an HTML card beside the tool fence.
    // The validated tool already supplies that title.
    if (index >= 0 && /<\/?[a-z]/i.test(lines[index]) && cleanProse(lines[index]).trim() === tool.title) lines[index] = "";
  }
  const result = [];
  let proseStart = 0;
  let fenceStart = 0;
  let fence;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/^[ \t]*(?:>[ \t]*)*/, "");
    if (fence) {
      const closer = line.trim();
      if (closer.length >= fence.length && [...closer].every(char => char === fence[0])) {
        result.push(lines.slice(fenceStart, i + 1).join("\n"));
        proseStart = i + 1;
        fence = undefined;
      }
      continue;
    }
    const marker = /^(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?(`{3,}|~{3,})/.exec(line)?.[1];
    if (!marker) continue;
    if (i > proseStart) result.push(cleanProse(lines.slice(proseStart, i).join("\n")));
    fence = marker;
    fenceStart = i;
  }
  if (fence) result.push(lines.slice(fenceStart).join("\n"));
  else if (proseStart < lines.length) result.push(cleanProse(lines.slice(proseStart).join("\n")));
  return result.join("\n");
}
