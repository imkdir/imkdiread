import { useEffect, useState } from "react";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import type { LibraryItem } from "../services/personalLibrary";

export function usePersonalMedia(item?: LibraryItem) {
  const { library } = usePersonalLibrary();
  const [result, setResult] = useState<{ item: LibraryItem; url?: string; error?: string }>();
  useEffect(() => {
    if (!item) return;
    const controller = new AbortController();
    let url: string | undefined;
    void library.open(item, controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setResult({ item, url });
    }).catch((cause) => {
      if (!controller.signal.aborted) setResult({ item, error: cause instanceof Error ? cause.message : "Couldn’t open this file." });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [item, library]);
  return result?.item === item ? result : undefined;
}
