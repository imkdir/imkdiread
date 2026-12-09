import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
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

const readerPhotoStorageKey = (accountId: string) => `plato.reader-wallpaper.${accountId}`;

function readReaderPhoto(accountId?: string): string | null {
  if (!accountId) return null;
  try { return window.localStorage.getItem(readerPhotoStorageKey(accountId)); }
  catch { return null; }
}

function wallpaperTopColor(image: HTMLImageElement) {
  const { clientWidth, clientHeight, naturalWidth, naturalHeight } = image;
  if (!clientWidth || !clientHeight || !naturalWidth || !naturalHeight) return;
  const scale = Math.max(clientWidth / naturalWidth, clientHeight / naturalHeight);
  const width = Math.min(naturalWidth, clientWidth / scale);
  const height = Math.min(naturalHeight, clientHeight / scale);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d");
  if (!context) return;
  try {
    context.drawImage(image, (naturalWidth - width) / 2, (naturalHeight - height) / 2,
      width, Math.max(1, height * 0.02), 0, 0, 1, 1);
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    if (alpha === 255) return `rgb(${red} ${green} ${blue})`;
  } catch { /* Some images cannot be sampled across origins. */ }
}

// ReaderLayoutContent is keyed by account. Home owns its slideshow state;
// Reader owns a saved photo identity (not an index or transient Blob URL).
export function useReaderWallpaper(mobile: boolean) {
  const { user } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const location = useLocation();
  const isHome = location.pathname === "/" && !(user && new URLSearchParams(location.search).has("quotes"));
  const isReader = /^\/(?:work|quote)\//.test(location.pathname);
  const detour = location.state as Partial<WallpaperHomeState> | null;
  const selectedWallpaper = user && detour?.wallpaperAccountId === user.id && typeof detour.wallpaperKey === "string" ? detour.wallpaperKey : null;
  const reduceMotion = useReducedMotion();
  const [hosted, setHosted] = useState<{ images: string[]; index: number }>();
  const [photoOffset, setPhotoOffset] = useState(0);
  const [homeSelectedKey, setHomeSelectedKey] = useState<string | null>(isHome ? selectedWallpaper : null);
  const [readerSelectedKey, setReaderSelectedKey] = useState<string | null>(() => readReaderPhoto(user?.id));
  const [readerSessionKey, setReaderSessionKey] = useState<string | null>(null);
  const [loadedPhoto, setLoadedPhoto] = useState<{ accountId?: string; url: string; topColor?: string }>();
  const [homeWallpaperRevision, setHomeWallpaperRevision] = useState(0);
  const lastDisplayedHomePhoto = useRef<string | undefined>(undefined);

  const locationPhotos = snapshot.items.filter(({ media }) => media === "image");
  const showNewest = useCallback(() => {
    // Uploading resets only Home's slideshow, never the Reader selection.
    setHomeSelectedKey(null);
    setPhotoOffset(0);
  }, []);
  const { images: uploaded, builtinImages } = usePersonalWallpapers(user?.id, showNewest);

  const albumPhotos: AlbumEntry[] = user ? [
    ...uploaded.map((url) => ({ key: url, source: getUploadedPreview(url, user.id) ?? url })),
    ...locationPhotos.map((item) => ({ key: itemKey(item.sourceId, item.path), item })),
    ...builtinImages.map(({ filename, url }) => ({ key: "builtin:" + filename, source: url })),
  ] : [];

  const photoCount = albumPhotos.length;
  const indexForKey = (key: string | null) => key ? albumPhotos.findIndex((entry) => entry.key === key) : -1;
  const homeSelectedIndex = indexForKey(homeSelectedKey);
  const homeIndex = homeSelectedIndex >= 0 ? homeSelectedIndex : photoCount ? photoOffset % photoCount : -1;
  const readerSelectedIndex = indexForKey(readerSelectedKey);
  const readerSessionIndex = indexForKey(readerSessionKey);
  const activeIndex = isReader && readerSelectedIndex >= 0 ? readerSelectedIndex
    : isReader && readerSessionIndex >= 0 ? readerSessionIndex : homeIndex;
  const activeEntry = activeIndex >= 0 ? albumPhotos[activeIndex] : undefined;
  const activeKey = activeEntry?.key;

  // Freeze the inherited wallpaper by identity for this reading session, even
  // if an upload or library refresh changes the order of the album. A missing
  // saved photo is not erased: its source may simply be disconnected.
  useEffect(() => {
    if (!isReader) {
      setReaderSessionKey(null);
    } else if (activeKey && readerSessionIndex < 0) {
      setReaderSessionKey(activeKey);
    }
  }, [isReader, activeKey, readerSessionIndex]);

  const selectPhoto = useCallback((key: string) => {
    if (isReader) {
      setReaderSelectedKey(key);
      setReaderSessionKey(key);
      if (user) {
        try { window.localStorage.setItem(readerPhotoStorageKey(user.id), key); }
        catch { /* The in-memory selection still works when storage is blocked. */ }
      }
    } else {
      setHomeSelectedKey(key);
    }
  }, [isReader, user]);

  const uploadedPhoto = usePersonalImage(activeEntry?.source);
  const personalPhoto = usePersonalMedia(activeEntry?.item);
  // Only an explicit photo selection changes the wallpaper on navigation.
  useEffect(() => { if (isHome && selectedWallpaper) setHomeSelectedKey(selectedWallpaper); }, [isHome, location.key, selectedWallpaper]);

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
        setHomeSelectedKey(null);
        setPhotoOffset((offset) => (homeIndex >= 0 ? homeIndex : offset) + 1);
      }
    }, homeSelectedKey ? 300_000 : 60_000);
    return () => window.clearInterval(timer);
  }, [isHome, user, photoCount, hosted?.images.length, homeSelectedKey, homeIndex]);

  const rotatePhoto = useCallback(() => {
    if (!isHome) return;
    setHomeSelectedKey(null);
    setPhotoOffset((offset) => (homeIndex >= 0 ? homeIndex : offset) + 1);
  }, [isHome, homeIndex]);

  const legacyPhoto = !user && hosted?.images.length
    ? hosted.images[(hosted.index + photoOffset) % hosted.images.length]
    : undefined;
  const photo = uploadedPhoto ?? personalPhoto?.url ?? (legacyPhoto ? resolveApiUrl(legacyPhoto) : undefined);
  const hasPhotos = user ? photoCount > 0 : Boolean(hosted?.images.length);
  const currentPhoto = hasPhotos && loadedPhoto?.accountId === user?.id ? loadedPhoto?.url : undefined;
  const topColor = mobile && currentPhoto && (isHome || isReader) ? loadedPhoto?.topColor : undefined;
  useEffect(() => {
    if (!topColor) return;
    const root = document.documentElement.style;
    root.setProperty("--wallpaper-top-color", topColor);
    return () => { root.removeProperty("--wallpaper-top-color"); };
  }, [topColor]);
  // Notify consumers only when a different Home photo is ready to crossfade.
  // A pending fetch, regenerated Blob URL, initial load, or Reader detour
  // is not a Home wallpaper rotation.
  const homePhotoKey = activeKey ?? legacyPhoto;
  useEffect(() => {
    if (!isHome) {
      lastDisplayedHomePhoto.current = undefined;
      return;
    }
    if (!homePhotoKey || !photo || currentPhoto !== photo) return;
    const previous = lastDisplayedHomePhoto.current;
    lastDisplayedHomePhoto.current = homePhotoKey;
    if (previous !== undefined && previous !== homePhotoKey) {
      setHomeWallpaperRevision(revision => revision + 1);
    }
  }, [isHome, homePhotoKey, photo, currentPhoto]);

  const photos = photo && photo !== currentPhoto ? [currentPhoto, photo] : [currentPhoto];
  const canRotate = user ? photoCount > 1 : mobile || (hosted?.images.length ?? 0) > 1;

  return {
    ready: Boolean(currentPhoto),
    homeWallpaperRevision,
    canRotate,
    rotatePhoto,
    selectPhoto,
    layer: (
      <div className="reader-layout__wallpaper" data-viewport-fixed={mobile || undefined} aria-hidden="true">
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
            onLoad={event => {
              if (url === photo) {
                setLoadedPhoto({ accountId: user?.id, url, topColor: mobile ? wallpaperTopColor(event.currentTarget) : undefined });
              }
            }}
          />
        ))}
      </AnimatePresence>
      </div>
    ),
  };
}
