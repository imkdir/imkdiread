import { useEffect, useRef, useState } from "react";
import { isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { geminiKeyHeaders, readGeminiKey } from "../services/conversationPreferences";
import type { QuoteNote } from "../services/quotePreviewsService";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

const ENDPOINT = "/api/quote-previews/semantic-search";
type SearchProgress = { total: number; indexed: number };
type SearchBatch = { status: "indexing"; total: number; indexed: number } | { status: "ready"; ids: number[] };

async function searchBatch(query: string, key: string, signal: AbortSignal): Promise<SearchBatch> {
  return requestBody(ENDPOINT, {
    method: "POST", redirect: "error", signal, timeoutMs: 35_000,
    headers: geminiKeyHeaders(ENDPOINT, key), body: JSON.stringify({ query, confirmed: true }),
  }, async response => {
    const data = await readJsonSafe<SearchBatch>(response);
    if (!response.ok) throw new Error(getApiErrorMessage(data, "Couldn’t search your quotes by meaning."));
    if (data?.status === "ready" && Array.isArray(data.ids) && data.ids.every(Number.isSafeInteger)) return data;
    if (data?.status === "indexing" && Number.isSafeInteger(data.total) && Number.isSafeInteger(data.indexed) &&
        data.indexed >= 0 && data.indexed <= data.total) return data;
    throw new Error("The server returned an unexpected semantic search response.");
  });
}

export function useQuoteSemanticSearch(scope: AccountScope, searchPanelOpen: boolean) {
  const active = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SearchProgress>();
  const [error, setError] = useState("");
  // Match exact text captured from the current collection as well as identity.
  // A refresh or edit must not continue presenting stale semantic matches.
  const [matches, setMatches] = useState<ReadonlyMap<number, string>>();
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (searchPanelOpen || !active.current) return;
    active.current.abort();
    active.current = null;
    setRunning(false);
    setProgress(undefined);
  }, [searchPanelOpen]);

  function clear() {
    active.current?.abort();
    active.current = null;
    setRunning(false);
    setProgress(undefined);
    setMatches(undefined);
    setError("");
  }

  async function search(query: string, notes: readonly QuoteNote[]) {
    if (active.current || !isCurrentAccountScope(scope)) return;
    setError("");
    if (!query.trim() || query.trim().length > 500) {
      setError("Enter a search of at most 500 characters.");
      return;
    }
    let key: string | null;
    try { key = readGeminiKey(scope.accountId); }
    catch { key = null; }
    if (!key) {
      setError("Add your own Gemini API key in Conversations settings to search by meaning.");
      return;
    }
    if (!window.confirm("Search by meaning with Gemini? Your search and unindexed Memory Palace quote text will be sent to Google using your API key. This may use your embedding quota or incur charges.")) return;
    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    setProgress(undefined);
    setMatches(undefined);
    const texts = new Map(notes.map(note => [note.id, note.text]));
    const current = () => active.current === controller && !controller.signal.aborted && isCurrentAccountScope(scope);
    try {
      let lastProgress: SearchProgress | undefined;
      let stalled = 0;
      while (current()) {
        // Removing or replacing a credential stops subsequent provider calls.
        if (readGeminiKey(scope.accountId) !== key) throw new Error("Your Gemini API key changed. Start the search again.");
        const batch = await searchBatch(query.trim(), key, controller.signal);
        if (!current()) return;
        if (batch.status === "ready") {
          setMatches(new Map(batch.ids.flatMap(id => texts.has(id) ? [[id, texts.get(id)!] as const] : [])));
          return;
        }
        setProgress(batch);
        if (lastProgress && batch.indexed <= lastProgress.indexed && batch.total === lastProgress.total) {
          if (++stalled >= 3) throw new Error("Your quote collection is changing. Try your meaning search again.");
        } else stalled = 0;
        lastProgress = batch;
      }
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : "Couldn’t search your quotes by meaning.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (isCurrentAccountScope(scope) && !controller.signal.aborted) {
          setRunning(false);
          setProgress(undefined);
        }
      }
    }
  }

  return { matches, running, progress, error, clear, search, dismissError: () => setError("") };
}
