import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import {
  getUploadedPreview,
  usePersonalWallpapers,
} from "../hooks/usePersonalWallpapers";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { type WallpaperHomeState } from "../services/readerResume";
import { itemKey, type LibraryItem } from "../services/personalLibrary";
import { request, resolveApiUrl } from "../utils/APIClient";
import { readJsonSafe } from "../utils/apiResponse";

type AlbumEntry = {
  key: string;
  source?: string | Blob;
  item?: LibraryItem;
};

// Owned by the persistent reader layout, not the Home route. The active photo
// is retained when opening a book; timed rotation runs only while at Home.
export function useReaderWallpaper(mobile: boolean) {
  const { user } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const location = useLocation();
  const isHome = location.pathname === "/";
  const detour = location.state as Partial<WallpaperHomeState> | null;
  const selectedWallpaper = user && detour?.wallpaperAccountId === user.id && typeof detour.wallpaperKey === "string" ? detour.wallpaperKey : null;
  const reduceMotion = useReducedMotion();
  const [hosted, setHosted] = useState<{ images: string[]; index: number }>();
  const [photoOffset, setPhotoOffset] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(selectedWallpaper);
  const [loadedPhoto, setLoadedPhoto] = useState<{ accountId?: string; url: string }>();

  const locationPhotos = snapshot.items.filter(({ media }) => media === "image");
  const showNewest = useCallback(() => {
    setSelectedKey(null);
    setPhotoOffset(0);
  }, []);
  const { images: uploaded, builtinImages } = usePersonalWallpapers(user?.id, showNewest);

  const albumPhotos: AlbumEntry[] = user ? [
    ...uploaded.map((url) => ({ key: url, source: getUploadedPreview(url, user.id) ?? url })),
    ...locationPhotos.map((item) => ({ key: itemKey(item.sourceId, item.path), item })),
    ...builtinImages.map(({ filename, url }) => ({ key: "builtin:" + filename, source: url })),
  ] : [];

  const photoCount = albumPhotos.length;
  const selectedIndex = selectedKey ? albumPhotos.findIndex((entry) => entry.key === selectedKey) : -1;
  const activeIndex = selectedIndex >= 0
    ? selectedIndex
    : photoCount
      ? photoOffset % photoCount
      : -1;
  const activeEntry = activeIndex >= 0 ? albumPhotos[activeIndex] : undefined;

  const uploadedPhoto = usePersonalImage(activeEntry?.source);
  const personalPhoto = usePersonalMedia(activeEntry?.item);
  // Only an explicit photo selection changes the wallpaper on navigation.
  useEffect(() => { if (isHome && selectedWallpaper) setSelectedKey(selectedWallpaper); }, [isHome, location.key, selectedWallpaper]);

  useEffect(() => {
    if (user) return;
    const controller = new AbortController();
    void request("/api/screensavers", { signal: controller.signal })
      .then((response) => readJsonSafe<{ images?: string[]; index?: number }>(response))
      .then((data) => {
        if (!controller.signal.aborted && data?.images) setHosted({ images: data.images, index: data.index ?? 0 });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [user]);

  useEffect(() => {
    if (!isHome || (user ? photoCount < 2 : (hosted?.images.length ?? 0) < 2)) return;
    // A manually selected wallpaper stays put for five minutes; tapping the
    // wallpaper resumes the normal one-minute rotation immediately.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setSelectedKey(null);
        setPhotoOffset((offset) => (activeIndex >= 0 ? activeIndex : offset) + 1);
      }
    }, selectedKey ? 300_000 : 60_000);
    return () => window.clearInterval(timer);
  }, [isHome, user, photoCount, hosted?.images.length, selectedKey, activeIndex]);

  const rotatePhoto = useCallback(() => {
    setSelectedKey(null);
    setPhotoOffset((offset) => (activeIndex >= 0 ? activeIndex : offset) + 1);
  }, [activeIndex]);

  const legacyPhoto = !user && hosted?.images.length
    ? hosted.images[(hosted.index + photoOffset) % hosted.images.length]
    : undefined;
  const photo = uploadedPhoto ?? personalPhoto?.url ?? (legacyPhoto ? resolveApiUrl(legacyPhoto) : undefined);
  const hasPhotos = user ? photoCount > 0 : Boolean(hosted?.images.length);
  const currentPhoto = hasPhotos && loadedPhoto?.accountId === user?.id ? loadedPhoto?.url : undefined;
  const photos = photo && photo !== currentPhoto ? [currentPhoto, photo] : [currentPhoto];
  const canRotate = user ? photoCount > 1 : mobile || (hosted?.images.length ?? 0) > 1;

  return {
    ready: Boolean(currentPhoto),
    canRotate,
    rotatePhoto,
    selectPhoto: setSelectedKey,
    layer: (
      <div className="reader-layout__wallpaper" aria-hidden="true">
      <AnimatePresence initial={false} key={user?.id ?? "guest"}>
        {photos.map(url => url && (
          <motion.img
            key={url}
            alt=""
            src={url}
            decoding="async"
            fetchPriority="high"
            className="reader-layout__wallpaper-image"
            initial={false}
            animate={{ opacity: url === currentPhoto ? 1 : 0 }}
            exit={reduceMotion ? undefined : { opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.35, ease: "easeOut" }}
            onLoad={() => { if (url === photo) setLoadedPhoto({ accountId: user?.id, url }); }}
          />
        ))}
      </AnimatePresence>
      </div>
    ),
  };
}
