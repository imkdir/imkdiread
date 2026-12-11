import { useParams } from "react-router-dom";
import { QuoteConversation } from "../components/QuoteConversation";
import "./QuoteConversationPage.css";

export function QuoteConversationPageWrapper() {
  const { id, quoteId } = useParams<{ id: string; quoteId: string }>();
  const workId = id || "";
  const parsedQuoteId = Number(quoteId);
  const isValidQuoteId = /^\d+$/.test(quoteId ?? "") && Number.isSafeInteger(parsedQuoteId) && parsedQuoteId > 0;
  if (!workId || !isValidQuoteId) {
    return (
      <div className="quote-conversation-page quote-conversation-page--empty">
        <p className="quote-conversation-page__empty-text">
          Conversation link is invalid.
        </p>
      </div>
    );
  }

  return (
    <div className="quote-conversation-page">
      <div className="quote-conversation-page__content">
        <QuoteConversation
          workId={workId}
          selectedQuoteId={parsedQuoteId}
          readOnly={true}
        />
      </div>
    </div>
  );
}
