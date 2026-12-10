import { personalAPI } from "./personalCatalogue";

/** A snapshot enhances the public Work link; it is never required to share it. */
export async function createWorkShare(id: string, captureSnapshot?: (signal: AbortSignal) => Promise<Blob>) {
  const fallback = { url: new URL(`/work/${encodeURIComponent(id)}`, window.location.origin).href };
  const plainShare = async () => {
    try {
      return await personalAPI<{ url: string }>(`/api/work-share/${encodeURIComponent(id)}/link`, { method: "POST", timeoutMs: 2000 });
    } catch { return fallback; }
  };
  if (!captureSnapshot) return plainShare();

  const controller = new AbortController();
  const signal = controller.signal;
  let timer: number | undefined;
  const snapshot = async () => {
    const blob = await captureSnapshot(signal);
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
