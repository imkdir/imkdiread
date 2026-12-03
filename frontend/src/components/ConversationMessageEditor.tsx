import { useLayoutEffect, useRef } from "react";
import { resizeTextarea } from "../utils/resizeConversationTextarea";

export function ConversationMessageEditor({
  value, onChange, onCancel, onSave, saveLabel, label, busy, saveDisabled,
}: {
  value: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onSave: () => void;
  saveLabel: string;
  label: string;
  busy: boolean;
  saveDisabled: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => resizeTextarea(input.current), [value]);

  return (
    <>
      <div className="quote-chat-message__edit-shell">
        <textarea
          ref={input}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (!busy) onCancel();
            } else if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (!busy && !saveDisabled) onSave();
            }
          }}
          aria-label={label}
          className="quote-chat-message__edit-input"
          dir="auto"
          readOnly={busy}
          autoFocus
        />
      </div>
      <div className="quote-chat-message__edit-actions">
        <button type="button" className="quote-chat-message__edit-button quote-chat-message__edit-button--ghost"
          onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="quote-chat-message__edit-button quote-chat-message__edit-button--primary"
          onClick={onSave} disabled={busy || saveDisabled}>{saveLabel}</button>
      </div>
    </>
  );
}
