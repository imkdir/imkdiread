import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { queryRevision } from "../application/queryInvalidation";
import { geminiKeyHeaders, readGeminiKey, subscribeConversationPreferences } from "../services/conversationPreferences";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

type SearchSource<Match> = {
  endpoint: string;
  resource: "quoteSearch" | "workConversations";
  subject: string;
  confirmation: true | "conversation-messages";
  disclosure: string;
  accepts: (value: unknown) => value is Match;
};
type SearchProgress = { total: number; indexed: number };
type SearchMode = "meaning" | "keyword";
type QuoteMatch = { id: number; text: string; title: string; pageNumber: number | null; createdAt: string | null };
type SearchBatch<Match> = { status: "indexing"; total: number; indexed: number } | { status: "ready"; matches: Match[] };
type SearchResult<Match> = { scope: AccountScope; revision: number; mode: SearchMode; matches: Match[] };
type ConsentRequest = { scope: AccountScope; revision: number; query: string; key: string };
type SearchAttempt = { controller: AbortController; revision: number };

function isQuoteMatch(value: unknown): value is QuoteMatch {
  if (!value || typeof value !== "object") return false;
  const match = value as Partial<QuoteMatch>;
  return typeof match.id === "number" && Number.isSafeInteger(match.id) && match.id > 0 &&
    typeof match.text === "string" && typeof match.title === "string" &&
    (match.pageNumber === null || Number.isSafeInteger(match.pageNumber)) &&
    (match.createdAt === null || typeof match.createdAt === "string");
}

type ConversationMatch = {
  conversationId: number; messageId: number; workId: string; title: string;
  workTitle: string; role: "user" | "assistant"; excerpt: string;
};

function isConversationMatch(value: unknown): value is ConversationMatch {
  if (!value || typeof value !== "object") return false;
  const match = value as Partial<ConversationMatch>;
  return typeof match.conversationId === "number" && Number.isSafeInteger(match.conversationId) && match.conversationId > 0 &&
    typeof match.messageId === "number" && Number.isSafeInteger(match.messageId) && match.messageId > 0 &&
    typeof match.workId === "string" && Boolean(match.workId) && typeof match.title === "string" &&
    typeof match.workTitle === "string" && typeof match.excerpt === "string" &&
    (match.role === "user" || match.role === "assistant");
}

export function useQuoteSearch(scope: AccountScope, searchPanelOpen: boolean) {
  return useRetrieval<QuoteMatch>(scope, searchPanelOpen, {
    endpoint: "/api/quotes/search", resource: "quoteSearch", subject: "quotes",
    confirmation: true, accepts: isQuoteMatch,
    disclosure: "Google receives your search and up to 2,000 UTF-8 bytes of each unindexed saved quote, including private-book quotes. Plato stores the resulting vectors. Your Gemini API quota and charges may apply.",
  });
}

export function useConversationSearch(scope: AccountScope) {
  return useRetrieval<ConversationMatch>(scope, true, {
    endpoint: "/api/conversations/search", resource: "workConversations", subject: "conversations",
    confirmation: "conversation-messages", accepts: isConversationMatch,
    disclosure: "Google receives your search and up to 2,000 UTF-8 bytes of each unindexed message and reply across all your books, including private text and inline excerpts. No attached files are sent. Plato stores the resulting vectors. Your Gemini API quota and charges may apply.",
  });
}

async function searchBatch<Match>(source: SearchSource<Match>, query: string, key: string | null, signal: AbortSignal): Promise<SearchBatch<Match>> {
  return requestBody(source.endpoint, {
    method: "POST", redirect: "error", signal, timeoutMs: 35_000,
    headers: key ? geminiKeyHeaders(source.endpoint, key) : undefined,
    body: JSON.stringify({ query, mode: key ? "meaning" : "keyword", confirmed: key ? source.confirmation : false }),
  }, async response => {
    const data = await readJsonSafe<SearchBatch<Match>>(response);
    if (!response.ok) throw new Error(getApiErrorMessage(data, `Couldn’t search your ${source.subject}.`));
    if (data?.status === "ready" && Array.isArray(data.matches) && data.matches.every(source.accepts)) return data;
    if (data?.status === "indexing" && Number.isSafeInteger(data.total) && Number.isSafeInteger(data.indexed) &&
        data.indexed >= 0 && data.indexed <= data.total) return data;
    throw new Error("The server returned an unexpected search response.");
  });
}

function credential(scope: AccountScope) {
  try { return readGeminiKey(scope.accountId); }
  catch { return null; }
}

// Each session and corpus has its own consent. Replacing or clearing
// a credential cancels an in-flight run and retires that confirmation.
function useRetrieval<Match>(scope: AccountScope, searchPanelOpen: boolean, source: SearchSource<Match>) {
  const active = useRef<SearchAttempt | null>(null);
  const consent = useRef<string | null>(null);
  const [pendingConsent, setPendingConsent] = useState<ConsentRequest>();
  const pending = useRef<ConsentRequest | undefined>(undefined);
  const revisionView = queryRevision(scope, source.resource);
  const revision = useSyncExternalStore(revisionView.subscribe, revisionView.getSnapshot);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SearchProgress>();
  const [error, setError] = useState("");
  const [result, setResult] = useState<SearchResult<Match>>();
  useEffect(() => {
    const unsubscribe = subscribeConversationPreferences(() => {
      const key = credential(scope);
      if (pending.current && pending.current.key !== key) dismissConsent();
      if (key === consent.current) return;
      consent.current = null;
      if (!active.current) return;
      active.current.controller.abort();
      active.current = null;
      setRunning(false);
      setProgress(undefined);
      setError("Your Gemini API key changed. Start the search again.");
    });
    return () => {
      unsubscribe();
      consent.current = null;
      pending.current = undefined;
      active.current?.controller.abort();
      active.current = null;
    };
  }, [scope]);
  useEffect(() => {
    const request = pending.current;
    if (request && (!searchPanelOpen || request.scope !== scope || request.revision !== revision)) dismissConsent();
    const attempt = active.current;
    if (!attempt || (searchPanelOpen && attempt.revision === revision)) return;
    attempt.controller.abort();
    active.current = null;
    setRunning(false);
    setProgress(undefined);
  }, [scope, searchPanelOpen, revision]);

  function dismissConsent() {
    pending.current = undefined;
    setPendingConsent(undefined);
  }

  function clear() {
    dismissConsent();
    active.current?.controller.abort();
    active.current = null;
    setRunning(false);
    setProgress(undefined);
    setResult(undefined);
    setError("");
  }

  function search(query: string) {
    if (active.current || pending.current || !searchPanelOpen || !isCurrentAccountScope(scope)) return;
    setError("");
    const term = query.trim();
    if (!term || term.length > 500 || new TextEncoder().encode(term).byteLength > 2000) {
      setError("Enter a search of at most 500 characters.");
      return;
    }
    const key = credential(scope);
    // Meaning is the default with Gemini configured. Keyless readers retain
    // plain-text keyword search without any transmission to a provider.
    if (key && consent.current !== key) {
      const request = { scope, revision: revisionView.getSnapshot(), query: term, key };
      pending.current = request;
      setPendingConsent(request);
      return;
    }
    void run(term, key);
  }

  function approveConsent() {
    const request = pending.current;
    dismissConsent();
    if (!request || !searchPanelOpen || active.current || request.scope !== scope ||
        !isCurrentAccountScope(scope) || request.revision !== revisionView.getSnapshot() ||
        request.key !== credential(scope)) return;
    consent.current = request.key;
    void run(request.query, request.key);
  }

  async function run(term: string, key: string | null) {
    const controller = new AbortController();
    const attempt = { controller, revision: revisionView.getSnapshot() };
    active.current = attempt;
    setRunning(true);
    setProgress(undefined);
    setResult(undefined);
    const current = () => active.current === attempt && !controller.signal.aborted &&
      isCurrentAccountScope(scope) && revisionView.getSnapshot() === attempt.revision;
    try {
      let lastProgress: SearchProgress | undefined;
      let stalled = 0;
      while (current()) {
        // Removing or replacing a credential stops subsequent provider calls.
        if (credential(scope) !== key) throw new Error("Your Gemini API key changed. Start the search again.");
        const batch = await searchBatch(source, term, key, controller.signal);
        if (!current()) return;
        if (credential(scope) !== key) throw new Error("Your Gemini API key changed. Start the search again.");
        if (batch.status === "ready") {
          setResult({ scope, revision: attempt.revision, mode: key ? "meaning" : "keyword", matches: batch.matches });
          return;
        }
        if (!key) throw new Error("The server returned an unexpected keyword search response.");
        setProgress(batch);
        if (lastProgress && batch.indexed <= lastProgress.indexed && batch.total === lastProgress.total) {
          if (++stalled >= 3) throw new Error("The collection is changing. Try your search again.");
        } else stalled = 0;
        lastProgress = batch;
      }
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : `Couldn’t search your ${source.subject}.`);
    } finally {
      if (active.current === attempt) {
        active.current = null;
        if (isCurrentAccountScope(scope) && !controller.signal.aborted) {
          setRunning(false);
          setProgress(undefined);
        }
      }
    }
  }

  // Committed content/metadata mutations retire this result without re-running
  // an external provider request. The reader can explicitly search again.
  const consentOpen = searchPanelOpen && Boolean(pendingConsent && pendingConsent.scope === scope && pendingConsent.revision === revision);
  return { consentOpen, disclosure: source.disclosure, approveConsent, dismissConsent,
    result: result?.scope === scope && result.revision === revision ? result : undefined, running, progress, error, clear, search, dismissError: () => setError("") };
}
