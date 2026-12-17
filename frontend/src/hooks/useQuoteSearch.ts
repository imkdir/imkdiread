import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { queryRevision } from "../application/queryInvalidation";
import { geminiKeyHeaders, readGeminiKey, subscribeConversationPreferences } from "../services/conversationPreferences";
import { readSearchPermission, SEARCH_DISCLOSURES, subscribeSearchPrivacy, writeSearchPermission, type SearchCorpus } from "../services/searchPrivacy";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

type SearchSource<Match> = {
  endpoint: string;
  resource: "quoteSearch" | "workConversations";
  subject: string;
  confirmation: true | "conversation-messages";
  corpus: SearchCorpus;
  accepts: (value: unknown) => value is Match;
};
type SearchProgress = { total: number; indexed: number };
type SearchMode = "meaning" | "keyword";
type QuoteMatch = { id: number; text: string; title: string; pageNumber: number | null; createdAt: string | null };
type SearchBatch<Match> = { status: "indexing"; total: number; indexed: number } | { status: "ready"; matches: Match[] };
type SearchResult<Match> = { scope: AccountScope; revision: number; mode: SearchMode; matches: Match[] };
type ConsentRequest = { scope: AccountScope; revision: number; query: string; key: string };
type SearchAttempt = { controller: AbortController; revision: number; key: string | null };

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
    confirmation: true, accepts: isQuoteMatch, corpus: "quotes",
  });
}

export function useConversationSearch(scope: AccountScope, searchPanelOpen: boolean) {
  return useRetrieval<ConversationMatch>(scope, searchPanelOpen, {
    endpoint: "/api/conversations/search", resource: "workConversations", subject: "conversations",
    confirmation: "conversation-messages", accepts: isConversationMatch, corpus: "conversations",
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

// The browser stores permission per account and corpus, not per API key.
// Each run still holds one credential and rechecks permission before and
// after transport, including changes from another tab.
function useRetrieval<Match>(scope: AccountScope, searchPanelOpen: boolean, source: SearchSource<Match>) {
  const active = useRef<SearchAttempt | null>(null);
  const { corpus } = source;
  const permission = useSyncExternalStore(subscribeSearchPrivacy, () => readSearchPermission(scope.accountId, corpus));
  const hasKey = useSyncExternalStore(subscribeConversationPreferences, () => Boolean(credential(scope)));
  const mode: SearchMode = permission !== "off" && hasKey ? "meaning" : "keyword";
  const [pendingConsent, setPendingConsent] = useState<ConsentRequest>();
  const pending = useRef<ConsentRequest | undefined>(undefined);
  const revisionView = queryRevision(scope, source.resource);
  const revision = useSyncExternalStore(revisionView.subscribe, revisionView.getSnapshot);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SearchProgress>();
  const [error, setError] = useState("");
  const [result, setResult] = useState<SearchResult<Match>>();
  useEffect(() => {
    function reconcile() {
      const key = credential(scope);
      const preference = readSearchPermission(scope.accountId, corpus);
      if (pending.current && (pending.current.key !== key || preference !== "ask")) dismissConsent();
      const attempt = active.current;
      if (!attempt?.key || (attempt.key === key && preference === "allow")) return;
      attempt.controller.abort();
      active.current = null;
      setRunning(false);
      setProgress(undefined);
      setError(preference !== "allow" ? "" : "Your Gemini API key changed. Start the search again.");
    }
    const unsubscribeCredential = subscribeConversationPreferences(reconcile);
    const unsubscribePrivacy = subscribeSearchPrivacy(reconcile);
    return () => {
      unsubscribeCredential();
      unsubscribePrivacy();
      pending.current = undefined;
      active.current?.controller.abort();
      active.current = null;
    };
  }, [scope, corpus]);
  useEffect(() => {
    const request = pending.current;
    if (request && (!searchPanelOpen || request.scope !== scope || request.revision !== revision || permission !== "ask" || !hasKey)) dismissConsent();
    const attempt = active.current;
    if (!attempt || (searchPanelOpen && attempt.revision === revision)) return;
    attempt.controller.abort();
    active.current = null;
    setRunning(false);
    setProgress(undefined);
  }, [scope, searchPanelOpen, revision, permission, hasKey]);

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
    const preference = readSearchPermission(scope.accountId, corpus);
    const key = preference === "off" ? null : credential(scope);
    if (key && preference === "ask") {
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
        request.key !== credential(scope) || readSearchPermission(scope.accountId, corpus) !== "ask") return;
    try {
      writeSearchPermission(scope, corpus, "allow");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save permission for Gemini search.");
      return;
    }
    void run(request.query, request.key);
  }

  async function run(term: string, key: string | null) {
    const controller = new AbortController();
    const attempt = { controller, revision: revisionView.getSnapshot(), key };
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
        if (key && readSearchPermission(scope.accountId, corpus) !== "allow") return;
        if (key && credential(scope) !== key) throw new Error("Your Gemini API key changed. Start the search again.");
        const batch = await searchBatch(source, term, key, controller.signal);
        if (!current()) return;
        if (key && readSearchPermission(scope.accountId, corpus) !== "allow") return;
        if (key && credential(scope) !== key) throw new Error("Your Gemini API key changed. Start the search again.");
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
  const consentOpen = searchPanelOpen && hasKey && permission === "ask" &&
    Boolean(pendingConsent && pendingConsent.scope === scope && pendingConsent.revision === revision);
  const currentResult = result?.scope === scope && result.revision === revision &&
    (result.mode === "keyword" || (permission === "allow" && hasKey)) ? result : undefined;
  return { consentOpen, disclosure: SEARCH_DISCLOSURES[corpus], mode, approveConsent, dismissConsent,
    result: currentResult, running, progress, error, clear, search, dismissError: () => setError("") };
}
