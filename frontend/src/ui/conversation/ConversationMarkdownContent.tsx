import { memo, type ReactNode } from "react";
import { AppIcon } from "../../components/AppIcon";
import type { SelectedConversationTool } from "../../utils/conversationPrompts";
import { parseAssistantMessageSections, parseUserMessageBlocks, renderAssistantBlocks } from "./ConversationMarkdown";

/** Shared presentation for assistant replies and descriptions of reusable tools. */
export const ConversationMarkdownContent = memo(function ConversationMarkdownContent({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const { contentBlocks, translatorNoteBlocks } = parseAssistantMessageSections(content);
  return (
    <div className={className ? `conv-md ${className}` : "conv-md"}>
      {renderAssistantBlocks(contentBlocks, "body")}
      {translatorNoteBlocks?.length ? (
        <div className="conv-note-card">
          <p className="conv-note-card__label">Translator note</p>
          <div className="conv-md conv-note-card__content">
            {renderAssistantBlocks(translatorNoteBlocks, "note")}
          </div>
        </div>
      ) : null}
    </div>
  );
});

/** Tool offsets have already been resolved by messageParts. Encode only for
 * block parsing, then restore the exact token at its original inline location.
 * The temporary marker is guaranteed absent from the original message. */
export function ConversationUserMarkdownContent({ parts }: {
  parts: readonly (string | SelectedConversationTool)[];
}) {
  const original = parts.filter((part): part is string => typeof part === "string").join("");
  let prefix = "\uE000";
  while (original.includes(prefix)) prefix += "\uE000";
  const tools: SelectedConversationTool[] = [];
  const text = parts.map(part => {
    if (typeof part === "string") return part;
    return `${prefix}${tools.push(part) - 1}\uE001`;
  }).join("");
  const tokenPattern = new RegExp(`${prefix}(\\d+)\uE001`, "g");
  function renderInline(line: string): ReactNode {
    const nodes: ReactNode[] = [];
    let cursor = 0;
    for (const match of line.matchAll(tokenPattern)) {
      const index = match.index!;
      const tool = tools[Number(match[1])];
      if (!tool) continue;
      nodes.push(line.slice(cursor, index));
      nodes.push(<span key={index} className="conv-tool-token"><AppIcon name="portion" size={16} /><span dir="auto">{tool.title}</span></span>);
      cursor = index + match[0].length;
    }
    nodes.push(line.slice(cursor));
    return nodes;
  }
  return <div className="conv-md conv-md--user">{renderAssistantBlocks(parseUserMessageBlocks(text), "user", renderInline)}</div>;
}
