import { useEffect, useState } from "react";
import type { AccountScope } from "../application/accountScope";
import { QueryLifecycle } from "../application/queryLifecycle";
import type { DictionaryIllustration, WordDefinition } from "../domain/knowledge";
import { lookupDictionaryIllustration } from "../services/dictionarySources";

const CACHE_LIMIT = 64;
const HIT_TTL = 24 * 60 * 60_000;
const MISS_TTL = 5 * 60_000;
type CacheEntry = { data: DictionaryIllustration | null; expiresAt: number };
const caches = new WeakMap<AccountScope, Map<string, CacheEntry>>();

function illustrationSubject(data: WordDefinition | null, word: string) {
  if (!data || data.provider === "free-dictionary") return "";
  // An explicit null is the new classifier's decision. Legacy vocabulary and
  // cached entries can still be enriched without another Gemini request.
  const subject = data.illustration_subject !== undefined
    ? data.illustration_subject
    : data.is_visualizable === true ? data.word || word : null;
  return typeof subject === "string" ? subject.normalize("NFC").trim() : "";
}

export function useDictionaryIllustration(scope: AccountScope, workId: string, word: string, data: WordDefinition | null, active: boolean) {
  const subject = illustrationSubject(data, word);
  const key = JSON.stringify([scope.generation, workId, subject]);
  const eligible = Boolean(workId && subject && subject.length <= 200);
  const [result, setResult] = useState<{ key: string; image: DictionaryIllustration | null }>();

  useEffect(() => {
    if (!active || !eligible) return;
    const cache = caches.get(scope) ?? new Map<string, CacheEntry>();
    caches.set(scope, cache);
    const owner = new QueryLifecycle<DictionaryIllustration | null>({
      scope, key,
      retrieve: async signal => {
        const entry = cache.get(key);
        if (entry && entry.expiresAt > Date.now()) return entry.data;
        return lookupDictionaryIllustration(workId, subject, signal);
      },
      publish: image => {
        const previous = cache.get(key);
        cache.delete(key);
        cache.set(key, previous && previous.expiresAt > Date.now() ? previous : { data: image, expiresAt: Date.now() + (image ? HIT_TTL : MISS_TTL) });
        while (cache.size > CACHE_LIMIT) {
          const first = cache.keys().next();
          if (first.done) break;
          cache.delete(first.value);
        }
        setResult({ key, image });
      },
      publishError: () => setResult({ key, image: null }),
    });
    void owner.load();
    return () => owner.cancel();
  }, [scope, workId, subject, key, active, eligible]);

  // Match identity rather than clearing in an effect: a previous word must
  // never flash its illustration while a different definition is selected.
  return eligible && result?.key === key ? result.image : null;
}
