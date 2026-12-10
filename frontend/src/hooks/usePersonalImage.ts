import { useEffect, useState } from "react";
import { createAccountController } from "../application/accountScope";
import { useAuth } from "../components/AuthContext";
import { requestBody, resolveApiUrl } from "../utils/APIClient";
import { photoThumbnail } from "../utils/imageProcessing";

export function usePersonalImage(source?: string | Blob, size?: "thumbnail") {
  const { scope } = useAuth();
  const [loaded, setLoaded] = useState<{ source: string | Blob; url: string }>();
  const local = source instanceof Blob;
  const privateURL = typeof source === "string" && source.startsWith("/api/");

  useEffect(() => {
    if (!source || (!local && !privateURL)) return;
    const controller = createAccountController(scope);
    let url: string | undefined;
    async function load() {
      const blob = source instanceof Blob ? source : await requestBody(String(source), { signal: controller.signal }, async (response) => response.ok ? response.blob() : undefined);
      if (!blob || controller.signal.aborted || !source) return;
      const display = size === "thumbnail" && blob.size > 256 * 1024 ? await photoThumbnail(blob, controller.signal) : blob;
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(display);
      setLoaded({ source, url });
    }
    void load().catch(() => {});
    return () => {
      controller.abort();
      if (url) {
        URL.revokeObjectURL(url);
        setLoaded(current => current?.url === url ? undefined : current);
      }
    };
  }, [scope, source, local, privateURL, size]);

  if (!source) return;
  if (local || privateURL) return loaded?.source === source ? loaded.url : undefined;
  return resolveApiUrl(source);
}
