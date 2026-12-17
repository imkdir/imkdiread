import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { queryRevision } from "../application/queryInvalidation";
import { geminiKeyHeaders, readGeminiKey } from "../services/conversationPreferences";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

const ENDPOINT = "/api/quotes/search";
type SearchProgress = { total: number; indexed: number };
type SearchMode = "meaning" | "keyword";
type QuoteMatch = { id: number; text: string; title: string; pageNumber: number | null; createdAt: string | null };
type SearchBatch = { status: "indexing"; total: number; indexed: number } | { status: "ready"; matches: QuoteMatch[] };
type SearchResult = { revision: number; mode: SearchMode; matches: QuoteMatch[] };
type SearchAttempt = { controller: AbortController; revision: number };

function isQuoteMatch(value: unknown): value is QuoteMatch {
  if (!value || typeof value !== "object") return false;
  const match = value as Partial<QuoteMatch>;
  return typeof match.id === "number" && Number.isSafeInteger(match.id) && match.id > 0 &&
    typeof match.text === "string" && typeof match.title === "string" &&
    (match.pageNumber === null || Number.isSafeInteger(match.pageNumber)) &&
    (match.createdAt === null || typeof match.createdAt === "string");
}

async function searchBatch(query: string, key: string | null, signal: AbortSignal): Promise<SearchBatch> {
  return requestBody(ENDPOINT, {
    method: "POST", redirect: "error", signal, timeoutMs: 35_000,
    headers: key ? geminiKeyHeaders(ENDPOINT, key) : undefined,
    body: JSON.stringify({ query, mode: key ? "meaning" : "keyword", confirmed: Boolean(key) }),
  }, async response => {
    const data = await readJsonSafe<SearchBatch>(response);
    if (!response.ok) throw new Error(getApiErrorMessage(data, "Couldn’t search your quotes."));
    if (data?.status === "ready" && Array.isArray(data.matches) && data.matches.every(isQuoteMatch)) return data;
    if (data?.status === "indexing" && Number.isSafeInteger(data.total) && Number.isSafeInteger(data.indexed) &&
        data.indexed >= 0 && data.indexed <= data.total) return data;
    throw new Error("The server returned an unexpected quote search response.");
  });
}

export function useQuoteSearch(scope: AccountScope, searchPanelOpen: boolean) {
  const active = useRef<SearchAttempt | null>(null);
  const consent = useRef(false);
  const revisionView = queryRevision(scope, "quoteSearch");
  const revision = useSyncExternalStore(revisionView.subscribe, revisionView.getSnapshot);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SearchProgress>();
  const [error, setError] = useState("");
  const [result, setResult] = useState<SearchResult>();
  useEffect(() => () => { active.current?.controller.abort(); active.current = null; }, []);
  useEffect(() => {
    const attempt = active.current;
    if (!attempt || (searchPanelOpen && attempt.revision === revision)) return;
    attempt.controller.abort();
    active.current = null;
    setRunning(false);
    setProgress(undefined);
  }, [searchPanelOpen, revision]);

  function clear() {
    active.current?.controller.abort();
    active.current = null;
    setRunning(false);
    setProgress(undefined);
    setResult(undefined);
    setError("");
  }

  async function search(query: string) {
    if (active.current || !isCurrentAccountScope(scope)) return;
    setError("");
    const term = query.trim();
    if (!term || term.length > 500 || new TextEncoder().encode(term).byteLength > 2000) {
      setError("Enter a search of at most 500 characters.");
      return;
    }
    let key: string | null;
    try { key = readGeminiKey(scope.accountId); }
    catch { key = null; }
    // Meaning is the default with Gemini configured. Keyless readers retain
    // plain-text keyword search without any transmission to a provider.
    if (key && !consent.current) {
      if (!window.confirm("Search quotes with Gemini? Your search and unindexed saved quote text, including private-book quotes, will be sent to Google using your API key. This may use your quota or incur charges.")) return;
      consent.current = true;
    }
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
        if (readGeminiKey(scope.accountId) !== key) throw new Error("Your Gemini API key changed. Start the search again.");
        const batch = await searchBatch(term, key, controller.signal);
        if (!current()) return;
        if (batch.status === "ready") {
          setResult({ revision: attempt.revision, mode: key ? "meaning" : "keyword", matches: batch.matches });
          return;
        }
        if (!key) throw new Error("The server returned an unexpected keyword search response.");
        setProgress(batch);
        if (lastProgress && batch.indexed <= lastProgress.indexed && batch.total === lastProgress.total) {
          if (++stalled >= 3) throw new Error("Your quote collection is changing. Try your search again.");
        } else stalled = 0;
        lastProgress = batch;
      }
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : "Couldn’t search your quotes.");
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

  // Committed quote/metadata mutations retire this result without re-running
  // an external provider request. The reader can explicitly search again.
  return { result: result?.revision === revision ? result : undefined, running, progress, error, clear, search, dismissError: () => setError("") };
}
