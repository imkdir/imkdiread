import type { ReactNode } from "react";

export type AssistantMessageBlock =
  | { type: "paragraph"; text: string }
  | { type: "separator" }
  | { type: "list"; ordered: boolean; items: AssistantMessageBlock[][]; start: number | null }
  | { type: "heading"; level: number; text: string }
  | { type: "blockquote"; blocks: AssistantMessageBlock[] }
  | { type: "code"; language: string | null; code: string };

export interface AssistantMessageSections {
  contentBlocks: AssistantMessageBlock[];
  translatorNoteBlocks: AssistantMessageBlock[] | null;
}

// Preserve indentation until the owning block has been identified. Each list
// item is a block container, not a line of text.
function listMarker(line: string) {
  const match = line.match(/^( *)([-+*]|\d{1,9}[.)])( +)(.*)$/);
  if (!match) return null;
  const ordered = /^\d/.test(match[2]);
  return {
    indent: match[1].length,
    marker: ordered ? match[2].slice(-1) : match[2],
    ordered,
    start: ordered ? Number.parseInt(match[2], 10) : null,
    contentIndent: match[1].length + match[2].length + match[3].length,
    text: match[4],
  };
}

function fenceMarker(line: string) {
  return line.match(/^ {0,3}(`{3,}|~{3,})\s*([^\s`~]*)[^\n]*$/);
}

function isSeparator(line: string) {
  return /^ {0,3}(?:\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,}|-(?:[ \t]*-){2,})\s*$/.test(line);
}

function startsBlock(line: string) {
  return Boolean(fenceMarker(line) || isSeparator(line) || /^ {0,3}(?:#{1,6}\s|>)/.test(line) || listMarker(line));
}

function parseAssistantMessageBlocks(content: string, depth = 0): AssistantMessageBlock[] {
  if (depth >= 32) return [{ type: "paragraph", text: content }];
  // Expand leading tabs to four-column tab stops, but never change code text.
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: AssistantMessageBlock[] = [];
  const structuralLine = (line: string) => line.replace(/^[ \t]+/, (prefix) => {
    let columns = 0;
    for (const char of prefix) columns += char === "\t" ? 4 - columns % 4 : 1;
    return " ".repeat(columns);
  });
  let i = 0;
  while (i < lines.length) {
    const line = structuralLine(lines[i]);
    if (!line.trim()) { i++; continue; }
    const fence = fenceMarker(line);
    if (fence) {
      const code: string[] = [];
      const closing = new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},}\\s*$`);
      i++;
      while (i < lines.length && !closing.test(lines[i])) code.push(lines[i++]);
      if (i < lines.length) i++;
      blocks.push({ type: "code", language: fence[2] || null, code: code.join("\n") });
      continue;
    }
    if (isSeparator(line)) { blocks.push({ type: "separator" }); i++; continue; }
    const heading = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].replace(/\s+#+$/, "") });
      i++;
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const match = lines[i].match(/^ {0,3}> ?(.*)$/);
        if (!match) break;
        quoteLines.push(match[1]);
        i++;
      }
      blocks.push({ type: "blockquote", blocks: parseAssistantMessageBlocks(quoteLines.join("\n"), depth + 1) });
      continue;
    }
    const marker = listMarker(line);
    if (marker && marker.indent <= 3) {
      const items: AssistantMessageBlock[][] = [];
      while (i < lines.length) {
        const item = listMarker(structuralLine(lines[i]));
        if (!item || item.indent !== marker.indent || item.marker !== marker.marker || isSeparator(structuralLine(lines[i]))) break;
        const body = [item.text];
        i++;
        let afterBlank = false;
        while (i < lines.length) {
          const next = structuralLine(lines[i]);
          if (!next.trim()) { body.push(""); afterBlank = true; i++; continue; }
          const indent = next.match(/^ */)![0].length;
          if (indent >= item.contentIndent) {
            // Strip only the owning item's content column. Preserve subsequent
            // indentation, including that of child lists and fenced code.
            body.push(next.slice(item.contentIndent));
          } else if (!afterBlank && !startsBlock(next)) {
            body.push(next.trimStart());
          } else break;
          afterBlank = false;
          i++;
        }
        items.push(parseAssistantMessageBlocks(body.join("\n"), depth + 1));
      }
      blocks.push({ type: "list", ordered: marker.ordered, items, start: marker.start });
      continue;
    }
    // Indented code at the block boundary must not become a heading or list.
    if (line.startsWith("    ")) {
      const code: string[] = [];
      while (i < lines.length) {
        const next = structuralLine(lines[i]);
        if (!next.trim()) code.push("");
        else if (next.startsWith("    ")) code.push(next.slice(4));
        else break;
        i++;
      }
      blocks.push({ type: "code", language: null, code: code.join("\n").replace(/\n+$/, "") });
      continue;
    }
    const paragraph = [line.trimStart()];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(structuralLine(lines[i]))) {
      paragraph.push(lines[i++].trimStart());
    }
    blocks.push({ type: "paragraph", text: paragraph.map((part, index) => {
      if (index === paragraph.length - 1) return part.trimEnd();
      if (/ {2,}$/.test(part) || (part.endsWith("\\") && !isEscaped(part, part.length - 1))) {
        return part.replace(/(?: {2,}|\\)$/, "") + "\n";
      }
      return part.trimEnd() + " ";
    }).join("") });
  }
  return blocks;
}

const TRANSLATION_LABEL = /^ {0,3}(?:\*\*|__)?translation\s*:(?:\*\*|__)?[ \t]*/i;
const NOTE_LABEL = /^ {0,3}(?:#{1,6}\s+)?(?:\*\*|__)?translator(?:['’]s)?\s+note(?:[ \t]*:(?:\*\*|__)?[ \t]*|(?:\*\*|__)[ \t]*:[ \t]*|(?:\*\*|__)?[ \t]*$)/i;

export function parseAssistantMessageSections(content: string): AssistantMessageSections {
  const lines = String(content || "").replace(/\r\n?/g, "\n").split("\n");
  let fence: string | null = null;
  let noteIndex = -1;
  let separatorIndex = -1;
  const first = lines.findIndex((line) => Boolean(line.trim()));
  const labeledTranslation = first >= 0 && TRANSLATION_LABEL.test(lines[first]);
  for (let i = 0; i < lines.length; i++) {
    if (fence) {
      if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(lines[i])) fence = null;
      continue;
    }
    const opening = fenceMarker(lines[i]);
    if (opening) { fence = opening[1]; continue; }
    if (NOTE_LABEL.test(lines[i]) && (i === 0 || !lines[i - 1].trim() || isSeparator(lines[i - 1]))) {
      noteIndex = i;
      break;
    }
    if (labeledTranslation && separatorIndex < 0 && /^ {0,3}---+\s*$/.test(lines[i])) separatorIndex = i;
  }
  if (noteIndex >= 0) {
    lines[noteIndex] = lines[noteIndex].replace(NOTE_LABEL, "");
    // Remove a separator immediately preceding the explicit note label.
    let previous = noteIndex - 1;
    while (previous >= 0 && !lines[previous].trim()) previous--;
    separatorIndex = previous >= 0 && /^ {0,3}---+\s*$/.test(lines[previous]) ? previous : noteIndex;
  } else if (separatorIndex >= 0) {
    noteIndex = separatorIndex + 1;
  }
  if (labeledTranslation) lines[first] = lines[first].replace(TRANSLATION_LABEL, "");
  const primary = separatorIndex >= 0 ? lines.slice(0, separatorIndex) : lines;
  const note = noteIndex >= 0 ? parseAssistantMessageBlocks(lines.slice(noteIndex).join("\n")) : [];
  return { contentBlocks: parseAssistantMessageBlocks(primary.join("\n")), translatorNoteBlocks: note.length ? note : null };
}

const INLINE_FORMAT_DELIMITERS = ["***", "___", "**", "__", "*", "_"] as const;

type InlineFormatType = "text" | "strong" | "emphasis" | "strong-emphasis";

interface InlineFormatSegment {
  type: InlineFormatType;
  content: string;
}

interface PlainInlineMarkdownSegment {
  type: "text" | "code" | "link";
  content: string;
  href?: string;
}

function resolveInlineFormatType(
  delimiter: (typeof INLINE_FORMAT_DELIMITERS)[number],
): InlineFormatType {
  if (delimiter === "***" || delimiter === "___") return "strong-emphasis";
  if (delimiter === "**" || delimiter === "__") return "strong";
  return "emphasis";
}

function isEscaped(text: string, index: number) {
  let slashes = 0;
  while (index > 0 && text[--index] === "\\") slashes++;
  return slashes % 2 === 1;
}

function protectedInlineEnd(text: string, index: number): number {
  if ((text[index] !== "`" && text[index] !== "[") || isEscaped(text, index)) return index;
  const rest = text.slice(index);
  const code = rest.match(/^(`+)([\s\S]*?)\1(?!`)/);
  if (code) return index + code[0].length;
  const link = rest.match(/^\[[^\]\n]+\]\([^)\n]+\)/);
  return link ? index + link[0].length : index;
}

function delimiterAt(text: string, index: number, opening: boolean) {
  if ((text[index] !== "*" && text[index] !== "_") || isEscaped(text, index)) return undefined;
  if (text[index - 1] === text[index] && !isEscaped(text, index - 1)) return undefined;
  const delimiter = INLINE_FORMAT_DELIMITERS.find((value) => text.startsWith(value, index));
  if (!delimiter) return undefined;
  const before = text[index - 1] ?? " ";
  const after = text[index + delimiter.length] ?? " ";
  if (opening ? /\s/.test(after) : /\s/.test(before)) return undefined;
  if (delimiter[0] === "_" && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)) return undefined;
  return delimiter;
}

function findNextInlineDelimiter(text: string, startIndex: number) {
  for (let index = startIndex; index < text.length; index++) {
    const end = protectedInlineEnd(text, index);
    if (end > index) { index = end - 1; continue; }
    const delimiter = delimiterAt(text, index, true);
    if (delimiter) return { delimiter, index };
  }
  return null;
}

function findClosingInlineDelimiter(
  text: string,
  delimiter: (typeof INLINE_FORMAT_DELIMITERS)[number],
  startIndex: number,
) {
  for (let index = startIndex; index < text.length; index++) {
    const end = protectedInlineEnd(text, index);
    if (end > index) { index = end - 1; continue; }
    const candidate = delimiterAt(text, index, false);
    if (candidate === delimiter) return index;
    // A longer closing run can end nested emphasis before the outer span.
    if (candidate && candidate[0] === delimiter[0] && candidate.length === 3 && delimiter.length < 3) {
      return index + candidate.length - delimiter.length;
    }
    if (candidate) index += candidate.length - 1;
  }
  return -1;
}

function parseAssistantInlineSegments(text: string): InlineFormatSegment[] {
  const segments: InlineFormatSegment[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const next = findNextInlineDelimiter(text, cursor);
    if (!next) { segments.push({ type: "text", content: text.slice(cursor) }); break; }
    if (next.index > cursor) segments.push({ type: "text", content: text.slice(cursor, next.index) });
    const start = next.index + next.delimiter.length;
    const closing = findClosingInlineDelimiter(text, next.delimiter, start);
    if (closing < 0 || !text.slice(start, closing).trim()) {
      segments.push({ type: "text", content: next.delimiter });
      cursor = start;
      continue;
    }
    segments.push({ type: resolveInlineFormatType(next.delimiter), content: text.slice(start, closing) });
    cursor = closing + next.delimiter.length;
  }
  return segments;
}

function normalizeAssistantMarkdownHref(rawHref: string) {
  const href = rawHref.trim();
  if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href;
  return null;
}

function parsePlainInlineMarkdownSegments(text: string): PlainInlineMarkdownSegment[] {
  const segments: PlainInlineMarkdownSegment[] = [];
  const tokenPattern = /(`+)([\s\S]*?)\1(?!`)|\[([^\]\n]+)\]\(([^)\n]+)\)/g;
  let cursor = 0;

  let match = tokenPattern.exec(text);
  while (match) {
    const matchIndex = match.index;
    if (isEscaped(text, matchIndex)) { match = tokenPattern.exec(text); continue; }
    if (matchIndex > cursor) {
      segments.push({ type: "text", content: text.slice(cursor, matchIndex) });
    }

    if (match[1]) {
      const code = match[2];
      segments.push({ type: "code", content: /^ .* $/.test(code) && /\S/.test(code) ? code.slice(1, -1) : code });
    } else {
      const href = normalizeAssistantMarkdownHref(match[4] || "");
      if (href) {
        segments.push({ type: "link", content: match[3] || href, href });
      } else {
        segments.push({ type: "text", content: match[0] });
      }
    }

    cursor = matchIndex + match[0].length;
    match = tokenPattern.exec(text);
  }

  if (cursor < text.length) {
    segments.push({ type: "text", content: text.slice(cursor) });
  }

  return segments;
}

function renderPlainInlineMarkdown(text: string, keyPrefix: string) {
  return parsePlainInlineMarkdownSegments(text).map((segment, index) => {
    const key = `${keyPrefix}-plain-${index}`;
    if (segment.type === "text") return <span key={key}>{segment.content.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, "$1")}</span>;
    if (segment.type === "code") {
      return (
        <code key={key} className="conv-md__code-inline">
          {segment.content}
        </code>
      );
    }
    return (
      <a
        key={key}
        href={segment.href}
        target="_blank"
        rel="noreferrer noopener"
        className="conv-md__link"
      >
        {segment.content}
      </a>
    );
  });
}

function renderAssistantInlineFormatting(text: string, keyPrefix = "inline"): ReactNode[] {
  return parseAssistantInlineSegments(text).map((segment, index) => {
    const key = `${keyPrefix}-${index}`;
    if (segment.type === "text") {
      return <span key={key}>{renderPlainInlineMarkdown(segment.content, key)}</span>;
    }

    const children = renderAssistantInlineFormatting(segment.content, key);
    if (segment.type === "strong") {
      return (
        <strong key={key} className="conv-md__strong">
          {children}
        </strong>
      );
    }
    if (segment.type === "strong-emphasis") {
      return (
        <strong key={key} className="conv-md__strong">
          <em className="conv-md__emphasis">{children}</em>
        </strong>
      );
    }
    return (
      <em key={key} className="conv-md__emphasis">
        {children}
      </em>
    );
  });
}

export function renderAssistantBlocks(blocks: AssistantMessageBlock[], keyPrefix: string): ReactNode[] {
  return blocks.map((block, index) => {
    if (block.type === "paragraph") {
      return (
        <p key={`${keyPrefix}-paragraph-${index}`} className="conv-msg__text conv-md__paragraph">
          {renderAssistantInlineFormatting(block.text)}
        </p>
      );
    }

    if (block.type === "separator") {
      return <hr key={`${keyPrefix}-separator-${index}`} className="conv-md__separator" />;
    }

    if (block.type === "heading") {
      const Heading = `h${block.level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return (
        <Heading
          key={`${keyPrefix}-heading-${index}`}
          className={`conv-md__heading conv-md__heading--${block.level}`}
        >
          {renderAssistantInlineFormatting(block.text)}
        </Heading>
      );
    }

    if (block.type === "blockquote") {
      return (
        <blockquote key={`${keyPrefix}-blockquote-${index}`} className="conv-md__blockquote">
          {renderAssistantBlocks(block.blocks, `${keyPrefix}-blockquote-${index}`)}
        </blockquote>
      );
    }

    if (block.type === "code") {
      return (
        <pre key={`${keyPrefix}-code-${index}`} className="conv-md__code-block">
          <code>{block.code}</code>
        </pre>
      );
    }

    if (block.ordered) {
      return (
        <ol
          key={`${keyPrefix}-list-${index}`}
          className="conv-md__list conv-md__list--ordered"
          start={block.start ?? undefined}
        >
          {block.items.map((item, itemIndex) => (
            <li key={`${keyPrefix}-list-item-${itemIndex}`} className="conv-md__list-item">
              {renderAssistantBlocks(item, `${keyPrefix}-list-${index}-item-${itemIndex}`)}
            </li>
          ))}
        </ol>
      );
    }

    return (
      <ul key={`${keyPrefix}-list-${index}`} className="conv-md__list">
        {block.items.map((item, itemIndex) => (
          <li key={`${keyPrefix}-list-item-${itemIndex}`} className="conv-md__list-item">
            {renderAssistantBlocks(item, `${keyPrefix}-list-${index}-item-${itemIndex}`)}
          </li>
        ))}
      </ul>
    );
  });
}
