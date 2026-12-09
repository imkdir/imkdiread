import { useLayoutEffect, useState } from "react";
import { requestBody } from "../utils/APIClient";
import { QueryLifecycle } from "../application/queryLifecycle";
import type { AccountScope } from "../application/accountScope";
import { readJsonSafe } from "../utils/apiResponse";

import type { OnlineProvider } from "../services/dictionarySources";
export type { OnlineProvider } from "../services/dictionarySources";

import type { WordData } from "../domain/knowledge";
export type { WordData } from "../domain/knowledge";

const PROVIDER_DELAYS: Record<OnlineProvider, number> = {
  "free-dictionary": 650,
  gemini: 1200,
};
const CACHE_LIMIT = 64;
const HIT_TTL = 30 * 24 * 60 * 60_000;
const MAX_ENTRY_BYTES = 24_000;
const MISS_TTL = 5 * 60_000;
type CacheEntry = { data?: WordData; expiresAt: number };
type Lookup = { key: string; data?: WordData };

function hasDefinition(data: WordData): boolean {
  return Boolean(data.context?.text?.trim() || data.lore_note?.trim() ||
    data.meanings?.some(({ definitions }) => definitions.some(({ definition }) => definition.trim())));
}

// Versioned, account-local storage; do not persist tokens or signed asset URLs.
function readCache(storageKey: string): Map<string, CacheEntry> {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? "[]") as Array<[string, CacheEntry]>;
    return new Map(raw.filter(([key, entry]) => typeof key === "string" && entry?.expiresAt > Date.now()).slice(-CACHE_LIMIT));
  } catch { return new Map(); }
}
function writeCache(storageKey: string, key: string, entry: CacheEntry) {
  try {
    if (JSON.stringify(entry).length > MAX_ENTRY_BYTES) return;
    const cache = readCache(storageKey);
    cache.delete(key);
    cache.set(key, entry);
    localStorage.setItem(storageKey, JSON.stringify([...cache].slice(-CACHE_LIMIT)));
  } catch { /* Storage may be unavailable or full. */ }
}

/** Provider-specific debounce and bounded cache, with shared query lifecycle authority. */
export function useOnlineDictionaryLookup(provider: OnlineProvider, workId: string, query: string, isOpen: boolean, scope: AccountScope) {
  // Preserve case: e.g. Polish and polish can refer to different entries.
  const term = query.normalize("NFC").trim().replace(/\s+/g, " ");
  const cacheKey = JSON.stringify([workId, provider, term]);
  const key = JSON.stringify([scope.generation, cacheKey]);
  const storageKey = scope.accountId ? `plato.dictionary-cache.v3.${scope.accountId}.${provider}` : "";
  const [lookup, setLookup] = useState<Lookup>();

  useLayoutEffect(() => {
    if (!isOpen || !workId || !term || term.length > 200) return;
    const owner = new QueryLifecycle<WordData | undefined>({
      scope, key,
      retrieve: async signal => {
        const cached = storageKey ? readCache(storageKey).get(cacheKey) : undefined;
        if (cached && cached.expiresAt > Date.now()) return cached.data;
        return requestBody(`/api/works/${encodeURIComponent(workId)}/context/lookup`, {
          method: "POST", body: JSON.stringify({ word: term, provider }), signal,
          timeoutMs: provider === "gemini" ? 75_000 : 15_000,
        }, async response => {
          const payload = await readJsonSafe<{ provider?: OnlineProvider; result?: WordData; code?: string }>(response);
          // A missing Work is not evidence that a dictionary lacks this word.
          if (response.status === 404 && payload?.code === "word_not_found") return undefined;
          if (!response.ok || payload?.provider !== provider || !payload.result) throw new Error("Dictionary lookup unavailable.");
          const data = { ...payload.result, provider };
          return hasDefinition(data) ? data : undefined;
        });
      },
      publish: data => {
        if (storageKey) {
          const existing = readCache(storageKey).get(cacheKey);
          writeCache(storageKey, cacheKey, existing ?? { data, expiresAt: Date.now() + (data ? HIT_TTL : MISS_TTL) });
        }
        setLookup({ key, data });
      },
      // Online services are supplemental; failures neither erase other results
      // nor become durable negative cache entries.
      publishError: () => {},
    });
    const cached = storageKey && readCache(storageKey).has(cacheKey);
    const timer = cached ? undefined : window.setTimeout(() => void owner.load(), PROVIDER_DELAYS[provider]);
    if (cached) void owner.load();
    return () => { window.clearTimeout(timer); owner.cancel(); };
  }, [isOpen, key, cacheKey, provider, scope, storageKey, term, workId]);

  // Retain the current detail during the closing animation; onClosed clears selection.
  return term && term.length <= 200 && lookup?.key === key ? lookup.data : undefined;
}
