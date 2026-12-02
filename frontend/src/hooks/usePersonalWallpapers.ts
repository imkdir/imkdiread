import { useEffect, useState } from "react";
import { personalAPI } from "../services/personalCatalogue";

const uploadedEvent = "plato-wallpaper-uploaded";
const deletedEvent = "plato-wallpaper-deleted";

export async function uploadWallpaper(file: File) {
  const body = new FormData();
  body.append("file", file);
  const { image } = await personalAPI<{ image: string }>("/api/screensavers/personal", { method: "POST", body, timeoutMs: 30_000 });
  window.dispatchEvent(new CustomEvent(uploadedEvent, { detail: image }));
}

export async function deleteWallpaper(url: string) {
  await personalAPI<{ success: boolean }>(url, { method: "DELETE" });
  window.dispatchEvent(new CustomEvent(deletedEvent, { detail: url }));
}

export function usePersonalWallpapers(accountId?: string, onUpload?: () => void) {
  const [stored, setStored] = useState<{ accountId: string; images: string[] }>();
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    const add = (event: Event) => {
      const image = (event as CustomEvent<string>).detail;
      setStored((current) => ({
        accountId,
        images: [image, ...(current?.accountId === accountId ? current.images.filter((url) => url !== image) : [])],
      }));
      onUpload?.();
    };
    const remove = (event: Event) => {
      const image = (event as CustomEvent<string>).detail;
      setStored((current) => ({
        accountId,
        images: current?.accountId === accountId ? current.images.filter((url) => url !== image) : [],
      }));
    };
    window.addEventListener(uploadedEvent, add);
    window.addEventListener(deletedEvent, remove);
    void personalAPI<{ images: string[] }>("/api/screensavers/personal", { signal: controller.signal })
      .then(({ images }) => {
        if (!controller.signal.aborted) {
          setStored((current) => ({ accountId, images: [...new Set([
            ...(current?.accountId === accountId ? current.images : []), ...images,
          ])] }));
        }
      }).catch(() => {});
    return () => {
      controller.abort();
      window.removeEventListener(uploadedEvent, add);
      window.removeEventListener(deletedEvent, remove);
    };
  }, [accountId, onUpload]);
  return stored?.accountId === accountId ? stored?.images ?? [] : [];
}
