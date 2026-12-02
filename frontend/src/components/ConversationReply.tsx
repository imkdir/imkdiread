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
      {suggestions.prompts.map((prompt, index) => (
        <div className="conversation-prompt-card" key={index}>
          <strong>{prompt.title}</strong>
          <p>{prompt.prompt}</p>
          {onSavePrompt && (
            <button type="button" className="quote-chat__inline-item"
              disabled={savedPrompts.some((item) => item.prompt === prompt.prompt)}
              onClick={() => onSavePrompt(prompt)}>
              {savedPrompts.some((item) => item.prompt === prompt.prompt) ? "Saved to tools" : "Save to tools"}
            </button>
          )}
        </div>
      ))}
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
