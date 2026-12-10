import { useState } from "react";

/** Presentation evidence is keyed to the resolved URL, not a domain record.
 * Keep only the latest failed URL for single-image previews, as before. */
export function useArtworkFailure(url?: string) {
  const [failedUrl, setFailedUrl] = useState<string>();
  return { failed: Boolean(url && failedUrl === url), onError: () => { if (url) setFailedUrl(url); } };
}

export function useArtworkState(url?: string) {
  const [loadedUrl, setLoadedUrl] = useState<string>();
  const { failed, onError } = useArtworkFailure(url);
  return {
    failed,
    ready: Boolean(url && loadedUrl === url && !failed),
    onLoad: () => { if (url) setLoadedUrl(url); },
    onError,
  };
}

/** Ordered fallback preserves all rejected URLs for this mounted presentation.
 * Callers retain source resolution, visibility admission and retry policy. */
export function useArtworkFallback() {
  const [failed, setFailed] = useState<string[]>([]);
  const hasFailed = (url: string) => failed.includes(url);
  return {
    hasFailed,
    select: (...urls: (string | undefined)[]) => urls.find(url => url && !hasFailed(url)),
    reject: (url: string) => setFailed(previous => previous.includes(url) ? previous : [...previous, url]),
  };
}
