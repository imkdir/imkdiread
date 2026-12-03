import { useCallback, useEffect, useState } from "react";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import type { LibraryItem, PersonalLibrary } from "../services/personalLibrary";

export function usePersonalMedia(item?: LibraryItem) {
  const { library } = usePersonalLibrary();
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const [result, setResult] = useState<{ item: LibraryItem; library: PersonalLibrary; attempt: number; url?: string; blob?: Blob; error?: string }>();
  useEffect(() => {
    if (!item) return;
    const controller = new AbortController();
    let url: string | undefined;
    void library.open(item, controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setResult({ item, library, attempt, url, blob });
    }).catch((cause) => {
      if (!controller.signal.aborted) setResult({ item, library, attempt, error: cause instanceof Error ? cause.message : "Couldn’t open this file." });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setResult(current => current && current.item === item && current.library === library && current.attempt === attempt ? undefined : current);
    };
  }, [item, library, attempt]);
  return result && result.item === item && result.library === library && result.attempt === attempt ? { ...result, retry } : undefined;
}
