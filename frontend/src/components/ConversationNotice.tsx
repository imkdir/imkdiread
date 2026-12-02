import type { ConversationIssue } from "../services/quoteConversationService";
import { AppIcon } from "./AppIcon";

export function ConversationDivider({ title, message }: { title: string; message?: string }) {
  return (
    <div className="quote-chat-message quote-chat-message--meta">
      <div className="quote-chat-message__meta-divider">
        <span>{title}</span>
      </div>
      {message && <p className="quote-chat-message__meta-detail">{message}</p>}
    </div>
  );
}

export function ConversationFailure({ issue, disabled, onRetry }: {
  issue: ConversationIssue;
  disabled: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="quote-chat-message quote-chat-message--meta">
      <div role="alert" className="quote-chat-message__notice">
        <ConversationDivider title="Reply interrupted" message={issue.message} />
      </div>
      {issue.retryable && (
        <button type="button" className="quote-chat-message__retry-action"
          onClick={onRetry} disabled={disabled} aria-label="Try again" title="Try again">
          <AppIcon name="retry" size={20} />
        </button>
      )}
    </div>
  );
}
