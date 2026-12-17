import { isCurrentAccountScope, type AccountScope } from "../application/accountScope";

export const SEARCH_DISCLOSURES = {
  quotes: "Google receives your search and up to 2,000 UTF-8 bytes of each unindexed saved quote, including private-book quotes. Plato stores the resulting vectors. Your Gemini API quota and charges may apply.",
  conversations: "Google receives your search and up to 2,000 UTF-8 bytes of each unindexed message and reply across all your books, including private text and inline excerpts. No attached files are sent. Plato stores the resulting vectors. Your Gemini API quota and charges may apply.",
} as const;

export type SearchCorpus = keyof typeof SEARCH_DISCLOSURES;
export type SearchPermission = "ask" | "allow" | "off";

const changed = "plato-search-privacy-changed";
const prefKey = (accountId: string, corpus: SearchCorpus) => `plato.search-privacy.v1.${corpus}.${accountId}`;
// Honor a revocation in the current tab even if saving it to this browser fails.
const temporaryRevocations = new Set<string>();

export function subscribeSearchPrivacy(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", listener);
  };
}

export function readSearchPermission(accountId: string | undefined, corpus: SearchCorpus): SearchPermission {
  if (!accountId) return "off";
  const key = prefKey(accountId, corpus);
  if (temporaryRevocations.has(key)) return "off";
  try {
    const stored = localStorage.getItem(key);
    return stored === "allow" || stored === "off" ? stored : "ask";
  } catch { return "off"; }
}

export function writeSearchPermission(scope: AccountScope, corpus: SearchCorpus, value: SearchPermission) {
  if (!scope.accountId || !isCurrentAccountScope(scope)) throw new Error("Sign in to change search privacy.");
  const key = prefKey(scope.accountId, corpus);
  try {
    localStorage.setItem(key, value);
    temporaryRevocations.delete(key);
  } catch {
    if (value !== "allow") {
      temporaryRevocations.add(key);
      window.dispatchEvent(new Event(changed));
      throw new Error("Gemini search is off for this tab, but the browser couldn’t save that choice. Check Privacy again before reloading.");
    }
    throw new Error("Your browser couldn’t save permission for Gemini search.");
  }
  window.dispatchEvent(new Event(changed));
}
