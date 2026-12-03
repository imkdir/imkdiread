import { memo } from "react";
import { parseAssistantMessageSections, renderAssistantBlocks } from "./ConversationMarkdown";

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
