import { isCurrentAccountScope, requireAccountScope, type AccountScope } from "../application/accountScope";
import { accountQuery } from "../application/sharedQuery";
import { personalAPI, PersonalAPIError } from "./personalCatalogue";
import { prepareWallpaper } from "../utils/imageProcessing";

export type BuiltinPhoto = { filename: string; url: string };

const uploadedEvent = "plato-wallpaper-uploaded";
type Wallpapers = { images: string[]; builtinImages: BuiltinPhoto[]; loaded: boolean };
export const emptyWallpapers: Wallpapers = { images: [], builtinImages: [], loaded: false };
export const wallpapersQuery = accountQuery<Wallpapers | undefined>("personal-wallpapers", async signal => {
  try {
    const { images, builtinImages = [] } = await personalAPI<{ images: string[]; builtinImages?: BuiltinPhoto[] }>("/api/screensavers/personal", { signal });
    return { images, builtinImages, loaded: true };
  } catch (error) {
    if (error instanceof PersonalAPIError && (error.status === 401 || error.status === 403)) return undefined;
    throw error;
  }
}, (previous, next) => {
  if (!previous || !next) return next;
  const images = next.images.length === previous.images.length && next.images.every((url, i) => url === previous.images[i]) ? previous.images : next.images;
  const builtinImages = next.builtinImages.length === previous.builtinImages.length && next.builtinImages.every((item, i) => item.filename === previous.builtinImages[i].filename && item.url === previous.builtinImages[i].url) ? previous.builtinImages : next.builtinImages;
  return previous.loaded && images === previous.images && builtinImages === previous.builtinImages ? previous : { images, builtinImages, loaded: true };
});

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
    const owner = wallpapersQuery(scope);
    owner.update(previous => ({ ...(previous ?? emptyWallpapers), images: [url, ...(previous?.images ?? []).filter(image => image !== url)] }));
    if (!owner.getSnapshot().data?.loaded) owner.invalidate();
    window.dispatchEvent(new CustomEvent(uploadedEvent, { detail: url }));
  }
  return url;
}

export async function deleteWallpaper(url: string, scope: AccountScope): Promise<void> {
  requireAccountScope(scope);
  await personalAPI<{ success: boolean }>(url, { method: "DELETE" });
  if (!isCurrentAccountScope(scope)) return;
  if (latestPreview?.url === url) latestPreview = undefined;
  wallpapersQuery(scope).update(previous => previous && ({ ...previous, images: previous.images.filter(image => image !== url) }));
}

export async function removeBuiltinWallpaper(filename: string, scope: AccountScope): Promise<void> {
  requireAccountScope(scope);
  await personalAPI<{ success: boolean }>(
    "/api/screensavers/personal/builtin/" + encodeURIComponent(filename),
    { method: "DELETE" },
  );
  if (!isCurrentAccountScope(scope)) return;
  wallpapersQuery(scope).update(previous => previous && ({ ...previous, builtinImages: previous.builtinImages.filter(item => item.filename !== filename) }));
}

// An upload is also a presentation event: Home may choose the newest photo.
// Catalogue membership itself is published only by the resource owner.
export function subscribeWallpaperUpload(scope: AccountScope, listener: () => void) {
  const uploaded = () => { if (isCurrentAccountScope(scope)) listener(); };
  window.addEventListener(uploadedEvent, uploaded);
  return () => window.removeEventListener(uploadedEvent, uploaded);
}
