import geminiIcon from "../assets/dictionaries/gemini.svg";
import freeDictionaryIcon from "../assets/dictionaries/free-dict.png";

import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import type { OnlineProvider } from "../domain/knowledge";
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
