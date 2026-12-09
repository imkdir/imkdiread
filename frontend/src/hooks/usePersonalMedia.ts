import { useCallback, useEffect, useState } from "react";
import { usePersonalLibraryInstance } from "../components/PersonalLibraryContext";
import type { LibraryItem, PersonalLibrary } from "../services/personalLibrary";

export function usePersonalMedia(item?: LibraryItem, size?: "thumbnail") {
  const library = usePersonalLibraryInstance();
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const [result, setResult] = useState<{ item: LibraryItem; library: PersonalLibrary; attempt: number; size?: "thumbnail"; url?: string; blob?: Blob; error?: string }>();
  useEffect(() => {
    if (!item) return;
    const controller = new AbortController();
    let url: string | undefined;
    void library.open(item, controller.signal, size).then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setResult({ item, library, attempt, size, url, blob });
    }).catch((cause) => {
      if (!controller.signal.aborted) setResult({ item, library, attempt, size, error: cause instanceof Error ? cause.message : "Couldn’t open this file." });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setResult(current => current && current.item === item && current.library === library && current.attempt === attempt && current.size === size ? undefined : current);
    };
  }, [item, library, attempt, size]);
  return result && result.item === item && result.library === library && result.attempt === attempt && result.size === size ? { ...result, retry } : undefined;
}
