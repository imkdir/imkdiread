import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createAccountController, isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { queryRevision } from "../application/queryInvalidation";
import { geminiKeyHeaders, readGeminiKey, subscribeConversationPreferences } from "../services/conversationPreferences";
import { readSearchPermission, subscribeSearchPrivacy, writeSearchPermission, type SearchCorpus } from "../services/searchPrivacy";
import { requestBody } from "../utils/APIClient";
import { localCalendarDay } from "../utils/localCalendarDay";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

const ENDPOINT = "/api/palace/search";
const CORPORA = ["quotes", "conversations"] as const;
type Modes = { quotes: "meaning" | "keyword"; conversations: "meaning" | "keyword" | "excluded" };
type QuoteMatch = { kind: "quote"; id: number; text: string; excerpt: string; title: string; pageNumber: number | null; createdAt: string | null };
type MessageMatch = { kind: "message"; conversationId: number; messageId: number; workId: string; title: string;
  workTitle: string; role: "user" | "assistant"; excerpt: string };
type Match = QuoteMatch | MessageMatch;
type Progress = { total: number; indexed: number };
type ReadyBatch = { status: "ready"; matches: Match[]; degraded?: "gemini-quota" };
type SearchBatch = ({ status: "indexing" } & Progress) | ReadyBatch;
type Plan = { key: string | null; modes: Modes; ask: SearchCorpus[] };
type Request = { day: string; revision: string; term: string; plan: Plan };
type Attempt = Request & { controller: AbortController };
type Result = { scope: AccountScope; day: string; revision: string; modes: Modes } & Pick<ReadyBatch, "matches" | "degraded">;

function isMatch(value: unknown): value is Match {
  if (!value || typeof value !== "object") return false;
  const match = value as Partial<Match>;
  if (match.kind === "quote") {
    return typeof match.id === "number" && Number.isSafeInteger(match.id) && match.id > 0 &&
      typeof match.text === "string" && typeof match.excerpt === "string" && typeof match.title === "string" &&
      (match.pageNumber === null || Number.isSafeInteger(match.pageNumber)) &&
      (match.createdAt === null || typeof match.createdAt === "string");
  }
  return match.kind === "message" &&
    typeof match.conversationId === "number" && Number.isSafeInteger(match.conversationId) && match.conversationId > 0 &&
    typeof match.messageId === "number" && Number.isSafeInteger(match.messageId) && match.messageId > 0 &&
    typeof match.workId === "string" && Boolean(match.workId) && typeof match.title === "string" &&
    typeof match.workTitle === "string" && typeof match.excerpt === "string" &&
    (match.role === "user" || match.role === "assistant");
}

function quoteRange(day: string) {
  if (!day) return {};
  const { start, end } = localCalendarDay(day);
  return { quoteDateStart: start, quoteDateEnd: end };
}

async function searchBatch({ term, day, plan: { modes, key }, controller }: Attempt): Promise<SearchBatch> {
  return requestBody(ENDPOINT, {
    method: "POST", redirect: "error", signal: controller.signal, timeoutMs: 35_000,
    headers: key ? geminiKeyHeaders(ENDPOINT, key) : undefined,
    body: JSON.stringify({ query: term, ...modes, confirmed: CORPORA.filter(corpus => modes[corpus] === "meaning"), ...quoteRange(day) }),
  }, async response => {
    const data = await readJsonSafe<SearchBatch>(response);
    if (!response.ok) throw new Error(getApiErrorMessage(data, "Couldn’t search the Memory Palace."));
    if (data?.status === "ready" && (data.degraded === undefined || (key && data.degraded === "gemini-quota")) &&
      Array.isArray(data.matches) && data.matches.every(
      match => isMatch(match) && (modes.conversations !== "excluded" || match.kind === "quote"),
    )) return data;
    if (data?.status === "indexing" && Number.isSafeInteger(data.total) && Number.isSafeInteger(data.indexed) &&
        data.indexed >= 0 && data.indexed <= data.total) return data;
    throw new Error("The server returned an unexpected search response.");
  });
}

function credential(scope: AccountScope) {
  try { return readGeminiKey(scope.accountId); }
  catch { return null; }
}

function planSearch(scope: AccountScope, day: string): Plan {
  const key = credential(scope);
  const quotes = readSearchPermission(scope.accountId, "quotes");
  const conversations = readSearchPermission(scope.accountId, "conversations");
  const modes: Modes = {
    quotes: key && quotes !== "off" ? "meaning" : "keyword",
    conversations: day ? "excluded" : key && conversations !== "off" ? "meaning" : "keyword",
  };
  const ask = CORPORA.filter(corpus => modes[corpus] === "meaning" && (corpus === "quotes" ? quotes : conversations) === "ask");
  return { key: CORPORA.some(corpus => modes[corpus] === "meaning") ? key : null, modes, ask };
}

function disclosure({ modes }: Plan) {
  const quotes = modes.quotes === "meaning";
  const messages = modes.conversations === "meaning";
  const data = quotes && messages ? "each unindexed quote, message and reply"
    : quotes ? "each unindexed saved quote" : "each unindexed message and reply";
  const attachments = messages ? " This may include inline excerpts, but no attached files." : "";
  return `Google receives your search and up to 2,000 UTF-8 bytes of ${data}, including from private books.${attachments} Plato stores the resulting vectors. Your Gemini API quota and charges may apply.`;
}

function samePlan(a: Plan, b: Plan) {
  return a.key === b.key && CORPORA.every(corpus => a.modes[corpus] === b.modes[corpus]) &&
    a.ask.length === b.ask.length && a.ask.every(corpus => b.ask.includes(corpus));
}

function allowsSearchPlan(scope: AccountScope, plan: Plan) {
  return !plan.key || (credential(scope) === plan.key && CORPORA.every(corpus =>
    plan.modes[corpus] !== "meaning" || readSearchPermission(scope.accountId, corpus) === "allow"));
}

export function usePalaceSearch(scope: AccountScope, searchOpen: boolean, day: string) {
  const pending = useRef<Request | null>(null);
  const active = useRef<Attempt | null>(null);
  const [consent, setConsent] = useState<Request | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Progress>();
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result>();
  const quoteView = queryRevision(scope, "quoteSearch");
  const conversationView = queryRevision(scope, "workConversations");
  const qRevision = useSyncExternalStore(quoteView.subscribe, quoteView.getSnapshot);
  const cRevision = useSyncExternalStore(conversationView.subscribe, conversationView.getSnapshot);
  const revision = day ? String(qRevision) : `${qRevision}:${cRevision}`;
  const currentRevision = () => day ? String(quoteView.getSnapshot()) : `${quoteView.getSnapshot()}:${conversationView.getSnapshot()}`;
  const permissions = useSyncExternalStore(subscribeSearchPrivacy,
    () => CORPORA.map(corpus => readSearchPermission(scope.accountId, corpus)).join(":"));
  const key = useSyncExternalStore(subscribeConversationPreferences, () => credential(scope));

  function dismissConsent() {
    pending.current = null;
    setConsent(null);
  }

  function cancelRun() {
    active.current?.controller.abort();
    active.current = null;
    setRunning(false);
    setProgress(undefined);
  }

  function clear() {
    dismissConsent();
    cancelRun();
    setResult(undefined);
    setError("");
  }

  useLayoutEffect(() => {
    const request = pending.current;
    if (request && (!searchOpen || request.day !== day || request.revision !== revision ||
      !samePlan(request.plan, planSearch(scope, day)))) dismissConsent();
    const attempt = active.current;
    if (attempt && (!searchOpen || attempt.day !== day || attempt.revision !== revision ||
      !allowsSearchPlan(scope, attempt.plan))) cancelRun();
  }, [scope, searchOpen, day, revision, permissions, key]);

  useEffect(() => () => {
    active.current?.controller.abort();
    active.current = null;
    pending.current = null;
  }, [scope]);

  function search(query: string) {
    if (active.current || pending.current || !searchOpen || !isCurrentAccountScope(scope)) return;
    setError("");
    const term = query.trim();
    if (!term || term.length > 500 || new TextEncoder().encode(term).byteLength > 2000) {
      setError("Enter a search of at most 500 characters.");
      return;
    }
    const plan = planSearch(scope, day);
    const request = { day, term, revision: currentRevision(), plan };
    if (plan.ask.length) {
      pending.current = request;
      setConsent(request);
    } else void run(request);
  }

  function approveConsent() {
    const request = pending.current;
    dismissConsent();
    if (!request || !searchOpen || active.current || !isCurrentAccountScope(scope) ||
      request.day !== day || request.revision !== currentRevision() || !samePlan(request.plan, planSearch(scope, day))) return;
    try {
      for (const corpus of request.plan.ask) writeSearchPermission(scope, corpus, "allow");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save permission for Gemini search.");
      return;
    }
    void run(request);
  }

  async function run(request: Request) {
    if (!allowsSearchPlan(scope, request.plan)) return;
    const controller = createAccountController(scope);
    const attempt = { ...request, controller };
    active.current = attempt;
    setRunning(true);
    setProgress(undefined);
    // Keep the local results visible while retrying the same typed query.
    // Editing the query or changing the date clears this snapshot first.
    setResult(previous => previous?.degraded === "gemini-quota" ? previous : undefined);
    const current = () => active.current === attempt && !controller.signal.aborted &&
      isCurrentAccountScope(scope) && currentRevision() === attempt.revision;
    try {
      let lastProgress: Progress | undefined;
      let stalled = 0;
      while (current() && allowsSearchPlan(scope, attempt.plan)) {
        const batch = await searchBatch(attempt);
        if (!current() || !allowsSearchPlan(scope, attempt.plan)) return;
        if (batch.status === "ready") {
          // A quota fallback carries only local matching results, not vectors
          // authorized by the original request's per-corpus privacy choices.
          const modes: Modes = batch.degraded === "gemini-quota"
            ? { quotes: "keyword", conversations: day ? "excluded" : "keyword" } : attempt.plan.modes;
          setResult({ scope, day, revision: attempt.revision, modes, matches: batch.matches, degraded: batch.degraded });
          return;
        }
        if (!attempt.plan.key) throw new Error("The server returned an unexpected keyword search response.");
        setProgress(batch);
        if (lastProgress && batch.indexed <= lastProgress.indexed && batch.total === lastProgress.total) {
          if (++stalled >= 3) throw new Error("The collection is changing. Try your search again.");
        } else stalled = 0;
        lastProgress = batch;
      }
    } catch (cause) {
      if (current() && allowsSearchPlan(scope, attempt.plan)) setError(cause instanceof Error ? cause.message : "Couldn’t search the Memory Palace.");
    } finally {
      if (active.current === attempt) {
        active.current = null;
        if (isCurrentAccountScope(scope)) {
          setRunning(false);
          setProgress(undefined);
        }
      }
      controller.abort();
    }
  }

  const consentOpen = searchOpen && consent?.day === day && consent.revision === revision &&
    samePlan(consent.plan, planSearch(scope, day));
  const currentResult = result?.scope === scope && result.day === day && result.revision === revision &&
    CORPORA.every(corpus => result.modes[corpus] !== "meaning" || !!key && readSearchPermission(scope.accountId, corpus) === "allow")
    ? result : undefined;
  return { consentOpen, disclosure: consentOpen && consent ? disclosure(consent.plan) : "",
    approveConsent, dismissConsent, result: currentResult, running, progress, error, clear, cancelRun, search };
}
