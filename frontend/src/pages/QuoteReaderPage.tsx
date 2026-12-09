import { QueryLifecycle } from "../application/queryLifecycle";
import { useEffect, useState } from "react";
import { Link, Navigate, useOutletContext, useParams } from "react-router-dom";
import { useAuth } from "../components/AuthContext";
import type { ReaderLayoutOutletContext } from "../components/ReaderLayout";
import { fetchQuoteResource } from "../services/quoteConversationService";
import type { Quote } from "../types";
import { DetailPageWrapper } from "./DetailPage";

type QuoteLookupState = {
  key: string;
  quote: Quote | null;
  error: string;
};

export function QuoteReaderPage() {
  const { scope } = useAuth();
  const { quoteId } = useParams<{ quoteId: string }>();
  const outletContext = useOutletContext<ReaderLayoutOutletContext | undefined>();
  const setActiveWorkId = outletContext?.setActiveWorkId;
  const parsedQuoteId = Number(quoteId);
  const isValidQuoteId =
    /^\d+$/.test(quoteId ?? "") &&
    Number.isSafeInteger(parsedQuoteId) &&
    parsedQuoteId > 0;
  const [retryToken, setRetryToken] = useState(0);
  const requestKey = `${scope.generation}:${parsedQuoteId}:${retryToken}`;
  const [state, setState] = useState<QuoteLookupState>();

  useEffect(() => {
    if (!isValidQuoteId) return;
    const query = new QueryLifecycle({
      scope, key: requestKey,
      retrieve: signal => fetchQuoteResource(parsedQuoteId, signal),
      publish: quote => setState({ key: requestKey, quote, error: "" }),
      publishError: cause => setState({ key: requestKey, quote: null, error: cause instanceof Error ? cause.message : "Couldn’t load quote." }),
    });
    void query.load();
    return () => query.cancel();
  }, [isValidQuoteId, parsedQuoteId, requestKey, scope]);

  const current = state?.key === requestKey ? state : undefined;
  const resolvedWorkId = current?.quote?.work_id ?? null;

  useEffect(() => {
    setActiveWorkId?.(resolvedWorkId);
    return () => setActiveWorkId?.(null);
  }, [resolvedWorkId, setActiveWorkId]);

  if (!isValidQuoteId) {
    return (
      <main className="detail-reader-error">
        <p role="alert">Quote link is invalid.</p>
        <Link to="/">Home</Link>
      </main>
    );
  }

  if (!current) return null;

  if (!current.quote?.work_id) {
    return (
      <main className="detail-reader-error">
        <p role="alert">{current.error || "Quote not found."}</p>
        <button type="button" onClick={() => setRetryToken((n) => n + 1)}>
          Retry
        </button>{" "}
        <Link to="/">Home</Link>
      </main>
    );
  }

  return (
    <DetailPageWrapper
      workId={current.quote.work_id}
      initialQuoteId={current.quote.id}
      initialQuote={current.quote}
      initialPage={current.quote.page_number ?? null}
    />
  );
}

export function QuotesRedirect() {
  const { quoteId } = useParams<{ quoteId: string }>();
  return <Navigate to={quoteId ? `/quote/${encodeURIComponent(quoteId)}` : "/"} replace />;
}
