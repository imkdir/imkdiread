import { AppIcon } from "./AppIcon";
import type { ConversationMessage } from "../types";
import { splitPromptSuggestions, type ReusablePrompt } from "../utils/conversationPrompts";
import { parseAssistantMessageSections, renderAssistantBlocks } from "./quoteConversationMarkdown";

export function ConversationReply({ message, savedPrompts, onSavePrompt }: {
  message: ConversationMessage;
  savedPrompts: ReusablePrompt[];
  onSavePrompt?: (prompt: ReusablePrompt) => void;
}) {
  const suggestions = splitPromptSuggestions(message.content);
  const assistantSections = parseAssistantMessageSections(suggestions.answer);
  return (
    <div className="quote-chat-message__rich-content">
      {renderAssistantBlocks(
        assistantSections.contentBlocks,
        `${message.id}-content`,
      )}
      {suggestions.prompts.map((tool, index) => {
        const added = savedPrompts.some((item) => item.prompt === tool.prompt);
        return (
          <article className="conversation-prompt-card" key={index}>
            <details>
              <summary>
                <AppIcon name="toolbox" size={22} />
                <strong dir="auto">{tool.title}</strong>
                {tool.brief && <span dir="auto" className="conversation-prompt-card__brief">{tool.brief}</span>}
                <span dir="auto" className="conversation-prompt-card__prompt">{tool.prompt}</span>
              </summary>
            </details>
            {onSavePrompt && (
              <button type="button" className="conversation-prompt-card__add" disabled={added}
                onClick={() => onSavePrompt(tool)}>
                {added ? "Added" : "Add tool"}
              </button>
            )}
          </article>
        );
      })}
      {assistantSections.translatorNoteBlocks?.length ? (
        <div className="quote-chat-message__note-card">
          <p className="quote-chat-message__note-label">
            Translator note
          </p>
          <div className="quote-chat-message__note-content">
            {renderAssistantBlocks(
              assistantSections.translatorNoteBlocks,
              `${message.id}-note`,
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
