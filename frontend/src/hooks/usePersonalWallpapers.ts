import { useEffect, useState } from "react";
import { personalAPI } from "../services/personalCatalogue";

export type BuiltinPhoto = { filename: string; url: string };

const uploadedEvent = "plato-wallpaper-uploaded";
const deletedEvent = "plato-wallpaper-deleted";
const builtinRemovedEvent = "plato-builtin-wallpaper-removed";
const selectedEvent = "plato-wallpaper-selected";

const uploadedPreviewFiles = new Map<string, File>();

export function getUploadedPreviewFile(url: string): File | undefined {
  return uploadedPreviewFiles.get(url);
}

export async function uploadWallpaper(file: File): Promise<string> {
  const body = new FormData();
  body.append("file", file);
  const { image } = await personalAPI<{ image: string }>("/api/screensavers/personal", {
    method: "POST",
    body,
    timeoutMs: 30_000,
  });
  uploadedPreviewFiles.set(image, file);
  window.dispatchEvent(new CustomEvent(uploadedEvent, { detail: image }));
  return image;
}

export async function deleteWallpaper(url: string): Promise<void> {
  await personalAPI<{ success: boolean }>(url, { method: "DELETE" });
  uploadedPreviewFiles.delete(url);
  window.dispatchEvent(new CustomEvent(deletedEvent, { detail: url }));
}

export async function removeBuiltinWallpaper(filename: string): Promise<void> {
  await personalAPI<{ success: boolean }>(
    "/api/screensavers/personal/builtin/" + encodeURIComponent(filename),
    { method: "DELETE" },
  );
  window.dispatchEvent(new CustomEvent(builtinRemovedEvent, { detail: filename }));
}

export function selectHomeWallpaper(key: string): void {
  window.dispatchEvent(new CustomEvent(selectedEvent, { detail: key }));
}

export function onHomeWallpaperSelected(handler: (key: string) => void): () => void {
  const listener = (event: Event) => {
    const key = (event as CustomEvent<string>).detail;
    if (key) handler(key);
  };
  window.addEventListener(selectedEvent, listener);
  return () => window.removeEventListener(selectedEvent, listener);
}

type StoredWallpapers = {
  accountId: string;
  images: string[];
  builtinImages: BuiltinPhoto[];
  removedBuiltins: string[];
  loaded: boolean;
};

export function usePersonalWallpapers(accountId?: string, onUpload?: () => void) {
  const [stored, setStored] = useState<StoredWallpapers>();
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    const add = (event: Event) => {
      const image = (event as CustomEvent<string>).detail;
      setStored((current) => {
        const same = current?.accountId === accountId;
        return {
          accountId,
          images: [image, ...(same ? current.images.filter((url) => url !== image) : [])],
          builtinImages: same ? current.builtinImages : [],
          removedBuiltins: same ? current.removedBuiltins : [],
          loaded: same ? current.loaded : false,
        };
      });
      onUpload?.();
    };
    const remove = (event: Event) => {
      const image = (event as CustomEvent<string>).detail;
      setStored((current) => {
        const same = current?.accountId === accountId;
        return {
          accountId,
          images: same ? current.images.filter((url) => url !== image) : [],
          builtinImages: same ? current.builtinImages : [],
          removedBuiltins: same ? current.removedBuiltins : [],
          loaded: same ? current.loaded : false,
        };
      });
    };
    const removeBuiltin = (event: Event) => {
      const filename = (event as CustomEvent<string>).detail;
      setStored((current) => {
        const same = current?.accountId === accountId;
        return {
          accountId,
          images: same ? current.images : [],
          builtinImages: same ? current.builtinImages.filter((item) => item.filename !== filename) : [],
          removedBuiltins: [...new Set([...(same ? current.removedBuiltins : []), filename])],
          loaded: same ? current.loaded : false,
        };
      });
    };
    window.addEventListener(uploadedEvent, add);
    window.addEventListener(deletedEvent, remove);
    window.addEventListener(builtinRemovedEvent, removeBuiltin);
    void personalAPI<{ images: string[]; builtinImages?: BuiltinPhoto[] }>("/api/screensavers/personal", {
      signal: controller.signal,
    })
      .then(({ images, builtinImages = [] }) => {
        if (controller.signal.aborted) return;
        setStored((current) => {
          const same = current?.accountId === accountId;
          const removedSet = new Set(same ? current.removedBuiltins : []);
          return {
            accountId,
            images: [...new Set([...(same ? current.images : []), ...images])],
            builtinImages: builtinImages.filter((item) => !removedSet.has(item.filename)),
            removedBuiltins: same ? current.removedBuiltins : [],
            loaded: true,
          };
        });
      })
      .catch(() => {});
    return () => {
      controller.abort();
      window.removeEventListener(uploadedEvent, add);
      window.removeEventListener(deletedEvent, remove);
      window.removeEventListener(builtinRemovedEvent, removeBuiltin);
    };
  }, [accountId, onUpload]);

  if (!accountId || stored?.accountId !== accountId) {
    return { images: [] as string[], builtinImages: [] as BuiltinPhoto[], loaded: false };
  }
  return {
    images: stored.images,
    builtinImages: stored.builtinImages,
    loaded: stored.loaded,
  };
}
