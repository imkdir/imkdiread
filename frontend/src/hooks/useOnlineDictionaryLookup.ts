import { useEffect, useState } from "react";
import { request } from "../utils/APIClient";
import { readJsonSafe } from "../utils/apiResponse";

import type { OnlineProvider } from "../services/dictionarySources";
export type { OnlineProvider } from "../services/dictionarySources";

export interface WordData {
  word?: string;
  phonetic?: string;
  context?: { text: string } | null;
  lore_note?: string | null;
  provider?: OnlineProvider;
  dictionary_entries?: Array<{ dictionary: string; file: string; headword?: string }>;
  meanings?: Array<{
    partOfSpeech: string;
    definitions: Array<{ definition: string }>;
  }>;
}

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

/** Independent debounce, cancellation and bounded persistent cache. */
export function useOnlineDictionaryLookup(provider: OnlineProvider, workId: string, query: string, isOpen: boolean, accountId?: string) {
  // Preserve case: e.g. Polish and polish can refer to different entries.
  const term = query.normalize("NFC").trim().replace(/\s+/g, " ");
  const key = JSON.stringify([accountId, workId, provider, term]);
  const storageKey = accountId ? `plato.dictionary-cache.v2.${accountId}.${provider}` : "";
  const [lookup, setLookup] = useState<Lookup>();

  useEffect(() => {
    if (!isOpen || !workId || !term || term.length > 200) return;
    const cached = storageKey ? readCache(storageKey).get(key) : undefined;
    if (cached && cached.expiresAt > Date.now()) {
      // Refresh insertion order so frequently used entries survive eviction.
      writeCache(storageKey, key, cached);
      setLookup({ key, data: cached.data });
      return;
    }
    const controller = new AbortController();
    function publish(data?: WordData) {
      if (controller.signal.aborted) return;
      if (storageKey) writeCache(storageKey, key, { data, expiresAt: Date.now() + (data ? HIT_TTL : MISS_TTL) });
      setLookup({ key, data });
    }
    const timer = window.setTimeout(() => {
      void request(`/api/works/${encodeURIComponent(workId)}/context/lookup`, {
        method: "POST",
        body: JSON.stringify({ word: term, provider }),
        signal: controller.signal,
        timeoutMs: provider === "gemini" ? 75_000 : 15_000,
      }).then(async (response) => {
        const payload = await readJsonSafe<{ provider?: OnlineProvider; result?: WordData }>(response);
        if (controller.signal.aborted) return;
        // A missing word is cacheable briefly; transient failures are not.
        if (response.status === 404) { publish(); return; }
        if (!response.ok || payload?.provider !== provider || !payload.result) return;
        const data = { ...payload.result, provider };
        publish(hasDefinition(data) ? data : undefined);
      }).catch(() => {
        // Online services are supplemental; local/saved results stay usable.
        // Do not cache transient network failures or aborts.
      });
    }, PROVIDER_DELAYS[provider]);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [isOpen, key, provider, storageKey, term, workId]);

  // Retain the current detail during the closing animation; onClosed clears selection.
  return term && term.length <= 200 && lookup?.key === key ? lookup.data : undefined;
}
