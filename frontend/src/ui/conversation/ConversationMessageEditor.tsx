import { useLayoutEffect, useRef } from "react";
import { resizeTextarea } from "../../utils/resizeConversationTextarea";

export function ConversationMessageEditor({
  value,
  onChange,
  onCancel,
  onSave,
  saveLabel,
  label,
  busy,
  saveDisabled,
  constrainToContainer = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onSave: () => void;
  saveLabel: string;
  label: string;
  busy: boolean;
  saveDisabled: boolean;
  constrainToContainer?: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const textarea = input.current;
    if (!textarea) return;
    if (!constrainToContainer) {
      resizeTextarea(textarea);
      return;
    }

    const updateHeight = () => {
      const shell = shellRef.current;
      const stage = shell?.parentElement?.parentElement;
      if (!shell || !stage) {
        resizeTextarea(textarea);
        return;
      }
      const stageStyle = window.getComputedStyle(stage);
      const stagePaddingY =
        (Number.parseFloat(stageStyle.paddingTop) || 0) +
        (Number.parseFloat(stageStyle.paddingBottom) || 0);
      const editorStyle = shell.parentElement ? window.getComputedStyle(shell.parentElement) : null;
      const editorGap = Number.parseFloat(editorStyle?.rowGap || editorStyle?.gap || "0") || 0;
      const actionsHeight = actionsRef.current?.offsetHeight ?? 0;
      const shellStyle = window.getComputedStyle(shell);
      const shellChromeY =
        (Number.parseFloat(shellStyle.paddingTop) || 0) +
        (Number.parseFloat(shellStyle.paddingBottom) || 0) +
        (Number.parseFloat(shellStyle.borderTopWidth) || 0) +
        (Number.parseFloat(shellStyle.borderBottomWidth) || 0);
      const availableStageHeight = Math.max(0, stage.clientHeight - stagePaddingY);
      const maxTextareaHeight = Math.max(
        48,
        availableStageHeight - actionsHeight - editorGap - shellChromeY,
      );

      textarea.style.height = "auto";
      const naturalHeight = textarea.scrollHeight;
      if (naturalHeight > maxTextareaHeight) {
        textarea.style.height = `${maxTextareaHeight}px`;
        textarea.style.overflowY = "auto";
      } else {
        textarea.style.height = `${naturalHeight}px`;
        textarea.style.overflowY = "hidden";
      }
    };

    updateHeight();
    const stage = shellRef.current?.parentElement?.parentElement;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [constrainToContainer, value]);

  const shellNode = (
    <div ref={shellRef} className="conv-editor__shell">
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
        className="conv-editor__input"
        dir="auto"
        readOnly={busy}
        autoFocus
      />
    </div>
  );

  const actionsNode = (
    <div ref={actionsRef} className="conv-editor__actions">
      <button
        type="button"
        className="conv-editor__btn conv-editor__btn--ghost"
        onClick={onCancel}
        disabled={busy}
      >
        Cancel
      </button>
      <button
        type="button"
        className="conv-editor__btn conv-editor__btn--primary"
        onClick={onSave}
        disabled={busy || saveDisabled}
      >
        {saveLabel}
      </button>
    </div>
  );

  return (
    <>
      {shellNode}
      {actionsNode}
    </>
  );
}
