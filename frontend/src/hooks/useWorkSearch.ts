import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { Work } from "../types";
import type { AccountScope } from "../application/accountScope";
import { QueryLifecycle } from "../application/queryLifecycle";
import { personalAPI, PersonalAPIError } from "../services/personalCatalogue";

type Page = { key: string; rows: Work[]; nextOffset: number | null; ready: boolean; pending: boolean; error?: string; failedOffset?: number };
type PageRequest = { offset: number; prefix: number };
type PageResult = { request: PageRequest; rows: Work[]; nextOffset: number | null };
type SearchOwner = { query: QueryLifecycle<PageResult>; start: (request: PageRequest) => void; dispose: () => void };

// A parameterized search owns its admitted prefix only for the presentation.
// Arbitrary search strings do not become permanent account-cache entries.
export function useWorkSearch(term: string, scope: AccountScope, active: boolean, shelf?: string, revision = 0) {
  const key = JSON.stringify([term, scope.generation, shelf]);
  const [page, setPage] = useState<Page | undefined>(() => active && term ? { key, rows: [], nextOffset: 0, ready: false, pending: true } : undefined);
  const [attempt, setAttempt] = useState(0);
  const runKey = JSON.stringify([active, key, revision, attempt]);
  const [prevRunKey, setPrevRunKey] = useState(runKey);
  if (prevRunKey !== runKey) {
    setPrevRunKey(runKey);
    if (!active || !term) {
      setPage(previous => previous?.key === key ? previous : undefined);
    } else {
      setPage(previous => previous?.key === key && previous.ready ? { ...previous, pending: true, error: undefined, failedOffset: undefined } : { key, rows: [], nextOffset: 0, ready: false, pending: true });
    }
  }
  const committed = useRef<Page | undefined>(undefined);
  const owner = useRef<SearchOwner | undefined>(undefined);
  useLayoutEffect(() => { committed.current = page; }, [page]);

  useLayoutEffect(() => {
    if (!active || !term) return;
    const previous = committed.current?.key === key ? committed.current : undefined;
    const prefix = previous?.nextOffset ?? previous?.rows.length ?? 0;
    let alive = true;
    let command: PageRequest = { offset: 0, prefix };
    let timer: number | undefined;
    const query = new QueryLifecycle<PageResult>({
      scope, key, isActive: () => alive,
      retrieve: async signal => {
        const request = command;
        const rows = new Map<string, Work>();
        let cursor: number | null = request.offset;
        do {
          const params: URLSearchParams = new URLSearchParams({ q: term, offset: String(cursor) });
          if (shelf && shelf !== "all") params.set("shelf", shelf);
          const response: { results: Work[]; nextOffset: number | null } = await personalAPI(`/api/search?${params}`, { signal });
          if (signal.aborted) throw signal.reason;
          for (const row of response.results) rows.set(row.id, row);
          if (response.nextOffset !== null && response.nextOffset <= cursor!) throw new Error("Invalid search cursor.");
          cursor = response.nextOffset;
        } while (request.offset === 0 && cursor !== null && cursor < request.prefix);
        return { request, rows: [...rows.values()], nextOffset: cursor };
      },
      publish: result => setPage(previous => previous?.key === key ? {
        key, rows: result.request.offset ? [...new Map([...previous.rows, ...result.rows].map(row => [row.id, row])).values()] : result.rows,
        nextOffset: result.nextOffset, ready: true, pending: false,
      } : previous),
      publishError: error => {
        const offset = command.offset;
        setPage(previous => {
          if (previous?.key !== key) return previous;
          const denied = error instanceof PersonalAPIError && (error.status === 401 || error.status === 403);
          return { ...previous, ...(denied ? { rows: [], nextOffset: null } : {}), ready: true, pending: false,
            failedOffset: denied ? 0 : offset, error: error instanceof Error ? error.message : "Search failed." };
        });
      },
    });
    const current: SearchOwner = {
      query,
      start: request => {
        if (!alive || query.loading || timer !== undefined) return;
        command = request;
        setPage(previous => previous?.key === key ? { ...previous, pending: true, error: undefined, failedOffset: undefined } : previous);
        void query.load();
      },
      dispose: () => {
        alive = false;
        if (timer !== undefined) window.clearTimeout(timer);
        query.cancel();
      },
    };
    owner.current = current;
    timer = window.setTimeout(() => {
      timer = undefined;
      if (alive) void query.load();
    }, 300);
    return () => {
      current.dispose();
      if (owner.current === current) owner.current = undefined;
    };
  }, [active, key, scope, shelf, term, revision, attempt]);

  const current = page?.key === key ? page : undefined;
  const more = useCallback(() => {
    if (!active || !term || !current || current.pending || current.error || current.nextOffset === null) return;
    owner.current?.start({ offset: current.nextOffset, prefix: 0 });
  }, [active, current, term]);
  const retry = useCallback(() => {
    if (!active || !current?.error || owner.current?.query.loading) return;
    if (!current.failedOffset) { setAttempt(value => value + 1); return; }
    owner.current?.start({ offset: current.failedOffset, prefix: 0 });
  }, [active, current]);
  return { rows: current?.rows ?? [], ready: Boolean(current?.ready), pending: active && (!current || current.pending), moreAvailable: current?.nextOffset != null, error: current?.error, more, retry };
}
