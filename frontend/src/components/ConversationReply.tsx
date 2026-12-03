import type { Ref } from "react";
import { AppIcon } from "./AppIcon";
import type { ConversationMessage } from "../types";
import { splitPromptSuggestions, type SavedPrompt } from "../utils/conversationPrompts";
import { ConversationToolMessage, type ToolActions } from "./ConversationToolMessage";
import { parseAssistantMessageSections, renderAssistantBlocks } from "./quoteConversationMarkdown";

export function ConversationReply({ message, savedPrompts, toolActions, onCopy, replyRef }: {
  message: ConversationMessage;
  savedPrompts: SavedPrompt[];
  toolActions?: ToolActions;
  onCopy: (text: string) => void;
  replyRef: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={replyRef}>
      {splitPromptSuggestions(message.content).map(({ text, tool }, index) => {
        const key = message.id + "-" + index;
        if (tool) {
          const saved = savedPrompts.find((item) => (item.source_prompt ?? item.prompt) === tool.prompt)
            ?? savedPrompts.find((item) => item.prompt === tool.prompt);
          return <ConversationToolMessage key={key} text={text} suggestion={tool} messageKey={key}
            saved={saved} actions={toolActions} />;
        }
        const { contentBlocks, translatorNoteBlocks } = parseAssistantMessageSections(text);
        return (
          <div key={key} className="quote-chat-message quote-chat-message--assistant quote-chat-message--copyable">
            <div className="quote-chat-message__bubble">
              <div className="quote-chat-message__rich-content">
                {renderAssistantBlocks(contentBlocks, key)}
                {translatorNoteBlocks?.length ? (
                  <div className="quote-chat-message__note-card">
                    <p className="quote-chat-message__note-label">Translator note</p>
                    <div className="quote-chat-message__note-content">
                      {renderAssistantBlocks(translatorNoteBlocks, key + "-note")}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
            <button type="button" className="quote-chat-message__copy-action" onClick={() => onCopy(text)}
              aria-label="Copy response" title="Copy response">
              <AppIcon name="copy" size={22} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
