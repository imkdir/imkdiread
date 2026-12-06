import { useEffect, useRef, useState } from "react";
import { request } from "../utils/APIClient";
import { readJsonSafe } from "../utils/apiResponse";

export type OnlineProvider = "free-dictionary" | "gemini";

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
const MISS_TTL = 5 * 60_000;
type CacheEntry = { data?: WordData; expiresAt: number };
type Lookup = { key: string; data?: WordData };

function hasDefinition(data: WordData): boolean {
  return Boolean(data.context?.text?.trim() || data.lore_note?.trim() ||
    data.meanings?.some(({ definitions }) => definitions.some(({ definition }) => definition.trim())));
}

/** Each provider has its own debounce, cancellation and bounded reader-session cache. */
export function useOnlineDictionaryLookup(provider: OnlineProvider, workId: string, query: string, isOpen: boolean) {
  // Preserve case: e.g. Polish and polish can refer to different entries.
  const term = query.normalize("NFC").trim().replace(/\s+/g, " ");
  const key = JSON.stringify([workId, provider, term]);
  const cache = useRef(new Map<string, CacheEntry>());
  const [lookup, setLookup] = useState<Lookup>();

  useEffect(() => {
    if (!isOpen || !workId || !term || term.length > 200) return;
    const cached = cache.current.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      // Refresh insertion order so frequently used entries survive eviction.
      cache.current.delete(key);
      cache.current.set(key, cached);
      setLookup({ key, data: cached.data });
      return;
    }
    cache.current.delete(key);
    const controller = new AbortController();
    function publish(data?: WordData) {
      if (controller.signal.aborted) return;
      if (cache.current.size >= CACHE_LIMIT) {
        const oldest = cache.current.keys().next().value;
        if (oldest !== undefined) cache.current.delete(oldest);
      }
      cache.current.set(key, { data, expiresAt: data ? Infinity : Date.now() + MISS_TTL });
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
  }, [isOpen, key, provider, term, workId]);

  // Retain the current detail during the closing animation; onClosed clears selection.
  return term && term.length <= 200 && lookup?.key === key ? lookup.data : undefined;
}
