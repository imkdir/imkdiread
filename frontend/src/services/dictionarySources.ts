import geminiIcon from "../assets/dictionaries/gemini.svg";
import freeDictionaryIcon from "../assets/dictionaries/free-dict.png";

import { requireAccountScope, type AccountScope } from "../application/accountScope";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import type { DictionaryIllustration, OnlineProvider } from "../domain/knowledge";
export type { OnlineProvider } from "../domain/knowledge";
export interface DictionarySourcePreference { id: string; enabled: boolean }
export interface DictionarySource { id: string; name: string; iconUrl: string | null }
export interface DictionaryAppendix { name: string; file?: string; children?: DictionaryAppendix[] }
export interface DictionaryVolume extends DictionarySource { browserUrl: string; appendices: DictionaryAppendix[] }

export function fetchDictionaryCatalogue(signal: AbortSignal) {
  return requestBody("/api/dictionaries", { signal }, async response => {
    const data = await readJsonSafe<{ dictionaries?: DictionaryVolume[] }>(response);
    if (!response.ok || !Array.isArray(data?.dictionaries)) throw new Error(getApiErrorMessage(data, "Couldn’t load dictionaries."));
    return data.dictionaries;
  });
}

export interface DictionaryDocumentData {
  body: string;
  className?: string;
  language?: string;
  styles: string;
  browserUrl: string;
}

export interface DictionaryRecording {
  url: string;
  source: string;
  region?: string;
  phonetic?: string;
}

// Recently read entries can be reopened or saved without a second request.
const documentsByAccount = new WeakMap<AccountScope, Map<string, { data: DictionaryDocumentData; expires: number }>>();

export async function fetchDictionaryDocument(scope: AccountScope, id: string, file: string, signal: AbortSignal) {
  requireAccountScope(scope);
  signal.throwIfAborted();
  let entries = documentsByAccount.get(scope);
  if (!entries) { entries = new Map(); documentsByAccount.set(scope, entries); }
  const key = JSON.stringify([id, file]);
  const previous = entries.get(key);
  if (previous && previous.expires > Date.now()) {
    entries.delete(key);
    entries.set(key, previous);
    return previous.data;
  }
  const data = await requestBody(`/api/dictionaries/${encodeURIComponent(id)}/document?file=${encodeURIComponent(file)}`, { signal }, async response => {
    const data = await readJsonSafe<DictionaryDocumentData>(response);
    if (!response.ok || typeof data?.body !== "string") throw new Error(getApiErrorMessage(data, "Couldn’t load dictionary document."));
    return data;
  });
  if (data.body.length < 200_000) {
    entries.set(key, { data, expires: Date.now() + 60_000 });
    if (entries.size > 12) entries.delete(entries.keys().next().value!);
  }
  return data;
}

export function fetchDictionaryPronunciations(word: string, signal: AbortSignal) {
  return requestBody(`/api/dictionaries/pronunciations?word=${encodeURIComponent(word)}`, { signal }, async response => {
    const data = await readJsonSafe<{ recordings?: DictionaryRecording[] }>(response);
    if (!response.ok || !Array.isArray(data?.recordings)) throw new Error("Couldn’t load pronunciation.");
    return data.recordings;
  });
}

export function lookupDictionaries<T extends { matches?: unknown[] }>(
  query: string,
  enabledIds: string,
  signal: AbortSignal,
): Promise<T> {
  return requestBody(`/api/dictionaries/lookup?q=${encodeURIComponent(query)}&sources=${encodeURIComponent(enabledIds)}`, { signal }, async response => {
    const data = await readJsonSafe<T>(response);
    if (!response.ok || !Array.isArray(data?.matches)) throw new Error(getApiErrorMessage(data, "Couldn’t search dictionaries."));
    return data;
  });
}

export function lookupOnlineDictionary<T>(
  workId: string,
  term: string,
  provider: OnlineProvider,
  signal: AbortSignal,
): Promise<T | undefined> {
  return requestBody(`/api/works/${encodeURIComponent(workId)}/context/lookup`, {
    method: "POST",
    body: JSON.stringify({ word: term, provider, deferIllustration: true }),
    signal,
    timeoutMs: provider === "gemini" ? 75_000 : 15_000,
  }, async response => {
    const payload = await readJsonSafe<{ provider?: OnlineProvider; result?: T; code?: string }>(response);
    // A missing Work is not evidence that a dictionary lacks this word.
    if (response.status === 404 && payload?.code === "word_not_found") return undefined;
    if (!response.ok || payload?.provider !== provider || !payload.result) throw new Error("Dictionary lookup unavailable.");
    return payload.result;
  });
}

function isIllustrationUrl(value: unknown, host: string) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === host && !url.username && !url.password && !url.port;
  } catch { return false; }
}

export function lookupDictionaryIllustration(workId: string, subject: string, signal: AbortSignal): Promise<DictionaryIllustration | null> {
  return requestBody(`/api/works/${encodeURIComponent(workId)}/context/illustration`, {
    method: "POST", body: JSON.stringify({ subject }), signal, timeoutMs: 12_000,
  }, async response => {
    const payload = await readJsonSafe<{ illustration?: DictionaryIllustration | null }>(response);
    if (!response.ok || !payload || payload.illustration === undefined) throw new Error("Illustration unavailable.");
    const image = payload.illustration;
    if (!image) return null;
    if (!isIllustrationUrl(image.url, "upload.wikimedia.org") ||
        !isIllustrationUrl(image.articleUrl, "en.wikipedia.org") ||
        !isIllustrationUrl(image.sourceUrl, "commons.wikimedia.org") ||
        (image.licenseUrl !== null && !isIllustrationUrl(image.licenseUrl, "creativecommons.org")) ||
        !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width < 1 || image.height < 1 ||
        typeof image.subject !== "string" || typeof image.license !== "string" || typeof image.attribution !== "string") {
      throw new Error("Invalid illustration response.");
    }
    return image;
  });
}

export const onlineSources: ReadonlyArray<DictionarySource & { id: OnlineProvider; icon: string }> = [
  { id: "free-dictionary", name: "Free Dictionary", iconUrl: null, icon: freeDictionaryIcon },
  { id: "gemini", name: "Google Gemini", iconUrl: null, icon: geminiIcon },
];
export function normalizeDictionarySources(value: unknown): DictionarySourcePreference[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const { id, enabled } = item as Partial<DictionarySourcePreference>;
    if (typeof id !== "string" || !id || id.length > 100 || seen.has(id) || typeof enabled !== "boolean") return [];
    seen.add(id);
    return [{ id, enabled }];
  }).slice(0, 100);
}
export function orderedDictionarySources<T extends { id: string }>(sources: readonly T[], preferences: readonly DictionarySourcePreference[] = []): T[] {
  const byId = new Map(sources.map(source => [source.id, source]));
  const ordered: T[] = [];
  for (const { id } of preferences) {
    const source = byId.get(id);
    if (source) { ordered.push(source); byId.delete(id); }
  }
  return [...ordered, ...byId.values()];
}
export function dictionarySourceEnabled(id: string, preferences: readonly DictionarySourcePreference[] = []) {
  return preferences.find(source => source.id === id)?.enabled !== false;
}
