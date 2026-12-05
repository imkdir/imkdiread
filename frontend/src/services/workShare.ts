import { personalAPI } from "./personalCatalogue";
import { capturePanelContent } from "../ui/panel/capturePanelContent";

/** A snapshot enhances the public Work link; it is never required to share it. */
export async function createWorkShare(id: string, body?: HTMLElement) {
  const fallback = { url: new URL(`/work/${encodeURIComponent(id)}`, window.location.origin).href };
  const plainShare = async () => {
    try {
      return await personalAPI<{ url: string }>(`/api/work-share/${encodeURIComponent(id)}/link`, { method: "POST", timeoutMs: 2000 });
    } catch { return fallback; }
  };
  if (!body) return plainShare();

  const controller = new AbortController();
  const signal = controller.signal;
  let timer: number | undefined;
  const snapshot = async () => {
    const blob = await capturePanelContent(body, signal);
    signal.throwIfAborted();
    const form = new FormData(); form.append("image", blob, "work.png");
    return personalAPI<{ url: string }>(`/api/work-share/${encodeURIComponent(id)}`, { method: "POST", body: form, signal, timeoutMs: 30_000 });
  };
  try {
    const result = await Promise.race([
      snapshot(),
      new Promise<typeof fallback>(resolve => {
        timer = window.setTimeout(() => { resolve(fallback); controller.abort(); }, 12_000);
      }),
    ]);
    return result === fallback ? plainShare() : result;
  } catch {
    return plainShare();
  } finally {
    window.clearTimeout(timer);
    controller.abort();
  }
}
