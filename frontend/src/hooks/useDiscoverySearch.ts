import { useCallback, useEffect, useRef, useState } from "react";
import { personalAPI } from "../services/personalCatalogue";

export type DiscoveryKind = "works" | "authors" | "quotes" | "conversations";
type Page<T> = { key: string; rows: T[]; nextOffset: number | null; pending: boolean; error?: string };

// One request and cursor per domain. Never publish a result into a different
// account/query/shelf, even if the transport completes after cancellation.
export function useDiscoverySearch<T extends { id: string | number }>(kind: DiscoveryKind, term: string, accountId: string | undefined, active: boolean, shelf?: string, workId?: string) {
  const key = JSON.stringify([kind, term, accountId, shelf, workId]);
  const [page, setPage] = useState<Page<T>>();
  const flight = useRef<AbortController | undefined>(undefined);
  const load = useCallback(async (offset: number, controller: AbortController) => {
    try {
      const params = new URLSearchParams({ q: term, kind, offset: String(offset) });
      if (workId) params.set("workId", workId);
      if (shelf && shelf !== "all") params.set("shelf", shelf);
      const response = await personalAPI<{ results: T[]; nextOffset: number | null }>(`/api/search/discovery?${params}`, { signal: controller.signal });
      if (controller.signal.aborted || flight.current !== controller) return;
      setPage(previous => previous?.key === key ? { key, rows: offset ? [...new Map([...previous.rows, ...response.results].map(row => [row.id, row])).values()] : response.results, nextOffset: response.nextOffset, pending: false } : previous);
    } catch (error) {
      if (!controller.signal.aborted && flight.current === controller) setPage(previous => previous?.key === key ? { ...previous, pending: false, error: error instanceof Error ? error.message : "Search failed." } : previous);
    } finally {
      if (flight.current === controller) flight.current = undefined;
    }
  }, [key, kind, shelf, term, workId]);
  useEffect(() => {
    if (!active || !term) return;
    const controller = new AbortController();
    flight.current = controller;
    setPage({ key, rows: [], nextOffset: 0, pending: true });
    const timer = window.setTimeout(() => void load(0, controller), 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      flight.current?.abort();
      flight.current = undefined;
    };
  }, [active, key, load, term]);
  const current = active && page?.key === key ? page : undefined;
  const more = useCallback(() => {
    if (!active || !term || flight.current || !current || current.pending || current.nextOffset === null) return;
    const controller = new AbortController();
    flight.current = controller;
    setPage(previous => previous?.key === key ? { ...previous, pending: true, error: undefined } : previous);
    void load(current.nextOffset, controller);
  }, [active, current, key, load, term]);
  return { rows: current?.rows ?? [], pending: active && (!current || current.pending), moreAvailable: current?.nextOffset != null, error: current?.error, more };
}
