import { useEffect, useState } from "react";
import { request, resolveApiUrl } from "../utils/APIClient";

export function usePersonalImage(source?: string | File) {
  const [loaded, setLoaded] = useState<{ source: string | File; url: string }>();
  const local = source instanceof File;
  const privateURL = typeof source === "string" && source.startsWith("/api/");

  useEffect(() => {
    if (!source || (!local && !privateURL)) return;
    const controller = new AbortController();
    let url: string | undefined;
    async function load() {
      const blob = source instanceof File ? source : await request(String(source), { signal: controller.signal })
        .then((response) => response.ok ? response.blob() : undefined);
      if (!blob || controller.signal.aborted || !source) return;
      url = URL.createObjectURL(blob);
      setLoaded({ source, url });
    }
    void load().catch(() => {});
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, local, privateURL]);

  if (!source) return;
  if (source instanceof File || privateURL) return loaded?.source === source ? loaded.url : undefined;
  return resolveApiUrl(source);
}
