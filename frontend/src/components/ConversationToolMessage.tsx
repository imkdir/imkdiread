import { useRef, useState } from "react";
import { AppIcon } from "./AppIcon";
import { ConversationMessageEditor } from "./ConversationMessageEditor";
import type { ReusablePrompt, SavedPrompt } from "../utils/conversationPrompts";
import { parseAssistantMessageSections, renderAssistantBlocks } from "./quoteConversationMarkdown";

export interface ToolActions {
  add: (tool: ReusablePrompt, sourcePrompt?: string) => Promise<void>;
  remove: (tool: SavedPrompt) => Promise<void>;
  update: (tool: SavedPrompt, draft: ReusablePrompt) => Promise<void>;
}

export function ConversationToolMessage({ text, suggestion, saved, actions, messageKey }: {
  text: string;
  suggestion: ReusablePrompt;
  saved?: SavedPrompt;
  actions?: ToolActions;
  messageKey: string;
}) {
  const tool = saved ?? suggestion;
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const titleButton = useRef<HTMLButtonElement>(null);
  const description = text ? parseAssistantMessageSections(text) : null;
  const [firstLine, ...promptLines] = draft?.split("\n") ?? [];
  const title = firstLine?.trim() ?? "";
  const prompt = promptLines.join("\n").trim();
  const validDraft = title.length > 0 && title.length <= 100 && prompt.length > 0 && prompt.length <= 8000;

  async function perform(action: () => Promise<void>, fallback: string) {
    setPending(true);
    setError("");
    try {
      await action();
      if (draft !== null) {
        setExpanded(true);
        finishEditing();
      }
    } catch (error) {
      setError(error instanceof Error && error.message ? error.message : fallback);
    } finally {
      setPending(false);
    }
  }

  function finishEditing() {
    setDraft(null);
    setError("");
    requestAnimationFrame(() => titleButton.current?.focus());
  }

  function saveDraft() {
    if (!actions || !validDraft) return;
    const edited = { title, prompt, brief: tool.brief };
    void perform(() => saved ? actions.update(saved, edited) : actions.add(edited, suggestion.prompt),
      "Could not save the tool.");
  }

  return (
    <article className="quote-chat-message quote-chat-message--assistant conversation-tool-message">
      {description && (
        <div className="quote-chat-message__rich-content conversation-tool-message__description">
          {renderAssistantBlocks(description.contentBlocks, messageKey)}
          {description.translatorNoteBlocks && renderAssistantBlocks(description.translatorNoteBlocks, messageKey + "-extra")}
        </div>
      )}
      {actions && draft !== null ? (
        <div className="conversation-tool-message__editor">
          <ConversationMessageEditor value={draft} onChange={setDraft} onCancel={finishEditing} onSave={saveDraft}
            label="Tool title on the first line, prompt on the following lines" saveLabel="Save" busy={pending}
            saveDisabled={!validDraft} />
        </div>
      ) : (
        <div className="conversation-tool-message__row">
          <div className="conversation-prompt-card">
            <button ref={titleButton} type="button" className="conversation-prompt-card__title"
              aria-expanded={expanded} title={tool.title} onClick={() => setExpanded(!expanded)}>
              <AppIcon name="toolbox" size={22} />
              <strong dir="auto">{tool.title}</strong>
            </button>
            {expanded && <p className="conversation-prompt-card__prompt" dir="auto">{tool.prompt}</p>}
          </div>
          {actions && (
            <div className="conversation-tool-message__actions">
              <button type="button" className="quote-chat-message__hover-button" disabled={pending}
                aria-label={saved ? "Remove tool" : "Add tool"} title={saved ? "Remove tool" : "Add tool"}
                onClick={() => saved
                  ? void perform(() => actions.remove(saved), "Could not remove the tool.")
                  : void perform(() => actions.add(suggestion), "Could not add the tool.")}>
                <AppIcon name={saved ? "trash" : "plus"} size={18} />
              </button>
              <button type="button" className="quote-chat-message__hover-button" disabled={pending}
                aria-label="Edit tool" title="Edit tool" onClick={() => {
                  setError("");
                  setDraft(tool.title.replace(/[\r\n]+/g, " ") + "\n" + tool.prompt);
                }}>
                <AppIcon name="edit" size={18} />
              </button>
            </div>
          )}
        </div>
      )}
      {error && <p className="conversation-prompt-card__error" role="alert">{error}</p>}
    </article>
  );
}
