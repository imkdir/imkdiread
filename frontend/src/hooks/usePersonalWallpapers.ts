import { useAuth } from "../components/AuthContext";
import { createAccountController, isCurrentAccountScope, requireAccountScope, type AccountScope } from "../application/accountScope";
import { useEffect, useState } from "react";
import { personalAPI, PersonalAPIError } from "../services/personalCatalogue";
import { prepareWallpaper } from "../utils/imageProcessing";

export type BuiltinPhoto = { filename: string; url: string };

const uploadedEvent = "plato-wallpaper-uploaded";
const deletedEvent = "plato-wallpaper-deleted";
const builtinRemovedEvent = "plato-builtin-wallpaper-removed";

let latestPreview: { scope: AccountScope; url: string; image: Blob; thumbnail?: Blob } | undefined;

export function getUploadedPreview(url: string, accountId: string, thumbnail = false) {
  if (latestPreview && !isCurrentAccountScope(latestPreview.scope)) latestPreview = undefined;
  if (latestPreview?.url === url && latestPreview.scope.accountId === accountId) {
    return thumbnail ? latestPreview.thumbnail ?? latestPreview.image : latestPreview.image;
  }
}

export async function uploadWallpaper(file: File, scope: AccountScope): Promise<string> {
  requireAccountScope(scope);
  const { image, thumbnail } = await prepareWallpaper(file);
  requireAccountScope(scope);
  const body = new FormData();
  body.append("file", image);
  if (thumbnail) body.append("thumbnail", thumbnail);
  const { image: url } = await personalAPI<{ image: string }>("/api/screensavers/personal", {
    method: "POST",
    body,
    timeoutMs: 30_000,
  });
  if (isCurrentAccountScope(scope)) {
    if (latestPreview?.scope !== scope) {
      scope.signal.addEventListener("abort", () => { if (latestPreview?.scope === scope) latestPreview = undefined; }, { once: true });
    }
    latestPreview = { scope, url, image, thumbnail };
    window.dispatchEvent(new CustomEvent(uploadedEvent, { detail: url }));
  }
  return url;
}

export async function deleteWallpaper(url: string, scope: AccountScope): Promise<void> {
  requireAccountScope(scope);
  await personalAPI<{ success: boolean }>(url, { method: "DELETE" });
  if (!isCurrentAccountScope(scope)) return;
  if (latestPreview?.url === url) latestPreview = undefined;
  window.dispatchEvent(new CustomEvent(deletedEvent, { detail: url }));
}

export async function removeBuiltinWallpaper(filename: string, scope: AccountScope): Promise<void> {
  requireAccountScope(scope);
  await personalAPI<{ success: boolean }>(
    "/api/screensavers/personal/builtin/" + encodeURIComponent(filename),
    { method: "DELETE" },
  );
  if (!isCurrentAccountScope(scope)) return;
  window.dispatchEvent(new CustomEvent(builtinRemovedEvent, { detail: filename }));
}

type StoredWallpapers = {
  scope: AccountScope;
  images: string[];
  builtinImages: BuiltinPhoto[];
  loaded: boolean;
};

export function usePersonalWallpapers(accountId?: string, onUpload?: () => void) {
  const { scope } = useAuth();
  const [stored, setStored] = useState<StoredWallpapers>();
  useEffect(() => {
    if (!accountId || scope.accountId !== accountId || !isCurrentAccountScope(scope)) return;
    const controller = createAccountController(scope);
    const currentAccount = () => !controller.signal.aborted && isCurrentAccountScope(scope);
    // Replay only mutations that completed during this GET. A complete server
    // response otherwise owns membership; merging all previous URLs resurrects deletes.
    const added = new Set<string>();
    const removed = new Set<string>();
    const removedBuiltins = new Set<string>();
    let loading = true;
    const add = (event: Event) => {
      if (!currentAccount()) return;
      const image = (event as CustomEvent<string>).detail;
      if (loading) { removed.delete(image); added.delete(image); added.add(image); }
      setStored((current) => {
        const same = current?.scope === scope;
        return {
          scope,
          images: [image, ...(same ? current.images.filter((url) => url !== image) : [])],
          builtinImages: same ? current.builtinImages : [],
          loaded: same ? current.loaded : false,
        };
      });
      onUpload?.();
    };
    const remove = (event: Event) => {
      if (!currentAccount()) return;
      const image = (event as CustomEvent<string>).detail;
      if (loading) { added.delete(image); removed.add(image); }
      setStored((current) => {
        const same = current?.scope === scope;
        return {
          scope,
          images: same ? current.images.filter((url) => url !== image) : [],
          builtinImages: same ? current.builtinImages : [],
          loaded: same ? current.loaded : false,
        };
      });
    };
    const removeBuiltin = (event: Event) => {
      if (!currentAccount()) return;
      const filename = (event as CustomEvent<string>).detail;
      if (loading) removedBuiltins.add(filename);
      setStored((current) => {
        const same = current?.scope === scope;
        return {
          scope,
          images: same ? current.images : [],
          builtinImages: same ? current.builtinImages.filter((item) => item.filename !== filename) : [],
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
        if (!currentAccount()) return;
        const nextImages = [...new Set([...Array.from(added).reverse(), ...images])].filter(url => !removed.has(url));
        const nextBuiltins = builtinImages.filter((item) => !removedBuiltins.has(item.filename));
        setStored((current) => {
          const same = current?.scope === scope;
          return {
            scope,
            images: same && nextImages.length === current.images.length && nextImages.every((url, index) => url === current.images[index]) ? current.images : nextImages,
            builtinImages: same && nextBuiltins.length === current.builtinImages.length && nextBuiltins.every((item, index) => item.filename === current.builtinImages[index].filename && item.url === current.builtinImages[index].url) ? current.builtinImages : nextBuiltins,
            loaded: true,
          };
        });
      })
      .catch(error => {
        if (currentAccount() && error instanceof PersonalAPIError && (error.status === 401 || error.status === 403)) setStored(undefined);
      }).finally(() => { loading = false; added.clear(); removed.clear(); removedBuiltins.clear(); });
    return () => {
      controller.abort();
      window.removeEventListener(uploadedEvent, add);
      window.removeEventListener(deletedEvent, remove);
      window.removeEventListener(builtinRemovedEvent, removeBuiltin);
    };
  }, [accountId, onUpload, scope]);

  if (!accountId || stored?.scope !== scope || scope.accountId !== accountId) {
    return { images: [] as string[], builtinImages: [] as BuiltinPhoto[], loaded: false };
  }
  return {
    images: stored.images,
    builtinImages: stored.builtinImages,
    loaded: stored.loaded,
  };
}
