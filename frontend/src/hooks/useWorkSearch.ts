import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { Work } from "../types";
import { personalAPI, PersonalAPIError } from "../services/personalCatalogue";

type Page = { key: string; rows: Work[]; nextOffset: number | null; ready: boolean; pending: boolean; error?: string; failedOffset?: number };

// Query identity and refresh generation are distinct: refresh the admitted
// prefix atomically, rather than replacing it with the first page or skeletons.
export function useWorkSearch(term: string, accountId: string | undefined, active: boolean, shelf?: string, revision = 0) {
  const key = JSON.stringify([term, accountId, shelf]);
  const [page, setPage] = useState<Page>();
  const [attempt, setAttempt] = useState(0);
  const committed = useRef<Page | undefined>(undefined);
  const flight = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => { committed.current = page; }, [page]);
  const load = useCallback(async (offset: number, controller: AbortController, prefix = 0) => {
    const current = () => !controller.signal.aborted && flight.current === controller;
    try {
      const rows = new Map<string, Work>();
      let cursor: number | null = offset;
      do {
        const params = new URLSearchParams({ q: term, offset: String(cursor) });
        if (shelf && shelf !== "all") params.set("shelf", shelf);
        const response = await personalAPI<{ results: Work[]; nextOffset: number | null }>(`/api/search?${params}`, { signal: controller.signal });
        if (!current()) return;
        for (const row of response.results) rows.set(row.id, row);
        if (response.nextOffset !== null && response.nextOffset <= cursor!) throw new Error("Invalid search cursor.");
        cursor = response.nextOffset;
      } while (offset === 0 && cursor !== null && cursor < prefix);
      setPage(previous => previous?.key === key ? {
        key, rows: offset ? [...new Map([...previous.rows, ...rows.values()].map(row => [row.id, row])).values()] : [...rows.values()],
        nextOffset: cursor, ready: true, pending: false,
      } : previous);
    } catch (error) {
      if (current()) setPage(previous => {
        if (previous?.key !== key) return previous;
        const denied = error instanceof PersonalAPIError && (error.status === 401 || error.status === 403);
        return { ...previous, ...(denied ? { rows: [], nextOffset: null } : {}), ready: true, pending: false,
          failedOffset: denied ? 0 : offset, error: error instanceof Error ? error.message : "Search failed." };
      });
    } finally {
      if (flight.current === controller) flight.current = undefined;
    }
  }, [key, shelf, term]);
  useLayoutEffect(() => {
    // Drop a different query even while the drawer is closed.
    if (!active || !term) {
      setPage(previous => previous?.key === key ? previous : undefined);
      return;
    }
    const previous = committed.current?.key === key ? committed.current : undefined;
    const prefix = previous?.nextOffset ?? previous?.rows.length ?? 0;
    const controller = new AbortController();
    flight.current = controller;
    setPage(previous?.ready ? { ...previous, pending: true, error: undefined, failedOffset: undefined } : { key, rows: [], nextOffset: 0, ready: false, pending: true });
    const timer = window.setTimeout(() => void load(0, controller, prefix), 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      flight.current?.abort();
      flight.current = undefined;
    };
  }, [active, key, load, term, revision, attempt]);
  const current = page?.key === key ? page : undefined;
  const more = useCallback(() => {
    if (!active || !term || flight.current || !current || current.pending || current.error || current.nextOffset === null) return;
    const controller = new AbortController();
    flight.current = controller;
    setPage(previous => previous?.key === key ? { ...previous, pending: true } : previous);
    void load(current.nextOffset, controller);
  }, [active, current, key, load, term]);
  const retry = useCallback(() => {
    if (!active || !current?.error || flight.current) return;
    if (!current.failedOffset) { setAttempt(value => value + 1); return; }
    const controller = new AbortController();
    flight.current = controller;
    setPage(previous => previous?.key === key ? { ...previous, pending: true, error: undefined, failedOffset: undefined } : previous);
    void load(current.failedOffset, controller);
  }, [active, current, key, load]);
  return { rows: current?.rows ?? [], ready: Boolean(current?.ready), pending: active && (!current || current.pending), moreAvailable: current?.nextOffset != null, error: current?.error, more, retry };
}
