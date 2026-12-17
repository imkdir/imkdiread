import { readerPreferencePatch } from "../../../shared/readerPreferences.mjs";
import { itemKey } from "../domain/fileAssociations";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { usePersonalWallpapers } from "../hooks/usePersonalWallpapers";
import { getUploadedPreview } from "../services/wallpapers";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { type WallpaperHomeState } from "../services/readerResume";
import { type LibraryItem } from "../services/personalLibrary";
import { requestBody, resolveApiUrl } from "../utils/APIClient";
import { readJsonSafe } from "../utils/apiResponse";
import { publicImageUrl } from "../utils/publicImageUrl";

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

// Sample the wallpaper underneath a group of controls using its centered
// object-fit: cover geometry. The rail shares one decision; the opposite
// corner navigation control has its own sampling region.
const palaceRailSelector = "#reader-palace-calendar-bookmark, #reader-palace-search-bookmark, #reader-palace-selection-bookmark, #reader-palace-zoom-bookmark";
const palaceNavigationSelector = ".quote-notes-home__close";
const palaceHelpSelector = ".quote-notes-home__help";

function wallpaperControlLuminance(image: HTMLImageElement, selector: string) {
  const rect = image.getBoundingClientRect();
  if (!rect.width || !rect.height || !image.naturalWidth || !image.naturalHeight) return;
  const scale = Math.max(rect.width / image.naturalWidth, rect.height / image.naturalHeight);
  const originX = rect.left + (rect.width - image.naturalWidth * scale) / 2;
  const originY = rect.top + (rect.height - image.naturalHeight * scale) / 2;
  const handles = document.querySelectorAll<HTMLElement>(selector);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 8;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  let sum = 0, count = 0;
  const linear = (byte: number) => {
    const value = byte / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  };
  try {
    for (const handle of handles) {
      const bounds = handle.getBoundingClientRect();
      const left = Math.max(bounds.left, rect.left), right = Math.min(bounds.right, rect.right);
      const top = Math.max(bounds.top, rect.top), bottom = Math.min(bounds.bottom, rect.bottom);
      if (right <= left || bottom <= top) continue;
      context.clearRect(0, 0, 8, 8);
      context.drawImage(image, (left - originX) / scale, (top - originY) / scale,
        (right - left) / scale, (bottom - top) / scale, 0, 0, 8, 8);
      const data = context.getImageData(0, 0, 8, 8).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] !== 255) continue;
        sum += .2126 * linear(data[i]) + .7152 * linear(data[i + 1]) + .0722 * linear(data[i + 2]);
        count++;
      }
    }
  } catch { return; /* An unreadable image retains the neutral material. */ }
  return count ? sum / count : undefined;
}

// ReaderLayoutContent is keyed by account. Home owns its slideshow state;
// Reader owns a saved photo identity (not an index or transient Blob URL).
export function useReaderWallpaper(mobile: boolean) {
  const { user } = useAuth();
  const { library, snapshot } = usePersonalLibrary();
  const location = useLocation();
  const isHome = location.pathname === "/";
  const isPalace = Boolean(user) && isHome && new URLSearchParams(location.search).has("quotes");
  const wallpaperRef = useRef<HTMLDivElement>(null);
  const isReader = /^\/(?:work|quote)\//.test(location.pathname);
  const detour = location.state as Partial<WallpaperHomeState> | null;
  const selectedWallpaper = user && detour?.wallpaperAccountId === user.id && typeof detour.wallpaperKey === "string" ? detour.wallpaperKey : null;
  const reduceMotion = useReducedMotion();
  const [hosted, setHosted] = useState<{ images: string[]; index: number }>();
  const [photoOffset, setPhotoOffset] = useState(0);
  const [homeSelectedKey, setHomeSelectedKey] = useState<string | null>(isHome ? selectedWallpaper : null);
  const [localReaderKey, setLocalReaderKey] = useState(() => {
    const key = readReaderPhoto(user?.id);
    return readerPreferencePatch({ readerWallpaperKey: key }).readerWallpaperKey ? null : key;
  });
  const [readerSessionKey, setReaderSessionKey] = useState<string | null>(null);
  const [loadedPhoto, setLoadedPhoto] = useState<{ accountId?: string; url: string; topColor?: string }>();
  const [finishedPreview, setFinishedPreview] = useState<string>();
  const [homeWallpaperRevision, setHomeWallpaperRevision] = useState(0);
  const [displayedHomePhoto, setDisplayedHomePhoto] = useState<string | undefined>(undefined);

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
  const localReaderIndex = indexForKey(localReaderKey);
  const readerSelectedIndex = localReaderIndex >= 0 ? localReaderIndex : indexForKey(snapshot.preferences.readerWallpaperKey ?? null);
  const readerSessionIndex = indexForKey(readerSessionKey);
  const activeIndex = isReader && readerSelectedIndex >= 0 ? readerSelectedIndex
    : isReader && readerSessionIndex >= 0 ? readerSessionIndex : homeIndex;
  const activeEntry = activeIndex >= 0 ? albumPhotos[activeIndex] : undefined;
  const activeKey = activeEntry?.key;

  // Freeze the inherited wallpaper by identity for this reading session, even
  // if an upload or library refresh changes the order of the album. A missing
  // saved photo is not erased: its source may simply be disconnected.
  if (!isReader && readerSessionKey !== null) {
    setReaderSessionKey(null);
  } else if (isReader && activeKey && readerSessionIndex < 0 && readerSessionKey !== activeKey) {
    setReaderSessionKey(activeKey);
  }

  const selectPhoto = useCallback((key: string) => {
    if (isReader) {
      setReaderSessionKey(key);
      if (user) {
        const preference = readerPreferencePatch({ readerWallpaperKey: key });
        setLocalReaderKey(preference.readerWallpaperKey ? null : key);
        if (preference.readerWallpaperKey) library.saveReaderPreferences(preference);
        try {
          if (preference.readerWallpaperKey) window.localStorage.removeItem(readerPhotoStorageKey(user.id));
          else window.localStorage.setItem(readerPhotoStorageKey(user.id), key);
        } catch { /* The in-memory selection still works when storage is blocked. */ }
      }
    } else {
      setHomeSelectedKey(key);
    }
  }, [isReader, library, user]);

  const uploadedPhoto = usePersonalImage(activeEntry?.source);
  const personalPhoto = usePersonalMedia(activeEntry?.item);
  // Only an explicit photo selection changes the wallpaper on navigation.
  const [prevWallpaperNav, setPrevWallpaperNav] = useState({ isHome, key: location.key, selectedWallpaper });
  if (prevWallpaperNav.isHome !== isHome || prevWallpaperNav.key !== location.key ||
      prevWallpaperNav.selectedWallpaper !== selectedWallpaper) {
    setPrevWallpaperNav({ isHome, key: location.key, selectedWallpaper });
    if (isHome && selectedWallpaper) setHomeSelectedKey(selectedWallpaper);
  }

  useEffect(() => {
    if (user) return;
    const controller = new AbortController();
    void requestBody("/api/screensavers", { signal: controller.signal }, response =>
      readJsonSafe<{ images?: string[]; index?: number }>(response),
    )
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
  const preview = publicImageUrl(photo, "screensavers", "preview");
  const original = publicImageUrl(photo, "screensavers", "original") ?? photo;
  const hasPhotos = user ? photoCount > 0 : Boolean(hosted?.images.length);
  const currentPhoto = hasPhotos && loadedPhoto?.accountId === user?.id ? loadedPhoto?.url : undefined;
  const nextPhoto = preview && finishedPreview !== preview && currentPhoto !== original ? preview : original;
  const topColor = mobile && currentPhoto && (isHome || isReader) ? loadedPhoto?.topColor : undefined;
  useEffect(() => {
    if (!topColor) return;
    const root = document.documentElement.style;
    root.setProperty("--wallpaper-top-color", topColor);
    return () => { root.removeProperty("--wallpaper-top-color"); };
  }, [topColor]);
  useEffect(() => {
    if (!isPalace) return;
    return () => {
      delete document.documentElement.dataset.palaceBookmarkMaterial;
      delete document.documentElement.dataset.palaceNavigationMaterial;
      delete document.documentElement.dataset.palaceHelpMaterial;
    };
  }, [isPalace]);
  useEffect(() => {
    if (!isPalace) return;
    const root = document.documentElement;
    if (!currentPhoto) {
      root.dataset.palaceBookmarkMaterial = "light";
      root.dataset.palaceNavigationMaterial = "light";
      root.dataset.palaceHelpMaterial = "light";
      return;
    }
    const layer = wallpaperRef.current;
    if (!layer) return;
    let frame = 0;
    const sample = () => {
      frame = 0;
      // AnimatePresence keeps the departing image alive during its exit.
      const image = Array.from(layer.querySelectorAll<HTMLImageElement>("img.reader-layout__wallpaper-image"))
        .find(candidate => candidate.getAttribute("src") === currentPhoto);
      if (!image) return;
      const updateMaterial = (key: "palaceBookmarkMaterial" | "palaceNavigationMaterial" | "palaceHelpMaterial", selector: string) => {
        const luminance = wallpaperControlLuminance(image, selector);
        // Preserve the last valid decision through image/route mount gaps.
        if (luminance === undefined) return;
        const previous = root.dataset[key];
        const threshold = previous === "light" ? .29 : previous === "dark" ? .23 : .26;
        root.dataset[key] = luminance > threshold ? "dark" : "light";
      };
      updateMaterial("palaceBookmarkMaterial", palaceRailSelector);
      updateMaterial("palaceNavigationMaterial", palaceNavigationSelector);
      updateMaterial("palaceHelpMaterial", palaceHelpSelector);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sample); };
    schedule();
    // Recheck after the shared rail and wallpaper crossfade have settled.
    const settled = window.setTimeout(schedule, 400);
    const observer = new ResizeObserver(schedule);
    observer.observe(layer);
    // The rail can enter after a lazy route, or change slots independently
    // of the wallpaper element. Re-sample the actual handle footprints.
    const handles = new Set<Element>();
    const observeHandles = () => {
      const next = new Set<Element>(document.querySelectorAll(
        `${palaceRailSelector}, ${palaceNavigationSelector}, ${palaceHelpSelector}`));
      for (const handle of handles) if (!next.has(handle)) { observer.unobserve(handle); handles.delete(handle); }
      for (const handle of next) if (!handles.has(handle)) { observer.observe(handle); handles.add(handle); }
      schedule();
    };
    const railObserver = new MutationObserver(observeHandles);
    railObserver.observe(document.body, { childList: true });
    // The top-left control mounts inside the route, not the body portal.
    const content = layer.parentElement?.querySelector(".reader-layout__content");
    if (content) railObserver.observe(content, { childList: true });
    observeHandles();
    layer.addEventListener("load", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settled);
      observer.disconnect();
      railObserver.disconnect();
      layer.removeEventListener("load", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, [isPalace, currentPhoto]);
  // Notify consumers only when a different Home photo is ready to crossfade.
  // A pending fetch, regenerated Blob URL, initial load, or Reader detour
  // is not a Home wallpaper rotation.
  const homePhotoKey = activeKey ?? legacyPhoto;
  if (!isHome) {
    if (displayedHomePhoto !== undefined) setDisplayedHomePhoto(undefined);
  } else if (homePhotoKey && currentPhoto && (currentPhoto === preview || currentPhoto === original) && displayedHomePhoto !== homePhotoKey) {
    setDisplayedHomePhoto(homePhotoKey);
    if (displayedHomePhoto !== undefined) {
      setHomeWallpaperRevision(revision => revision + 1);
    }
  }

  const photos = nextPhoto && nextPhoto !== currentPhoto ? [currentPhoto, nextPhoto] : [currentPhoto];
  const canRotate = user ? photoCount > 1 : mobile || (hosted?.images.length ?? 0) > 1;

  return {
    ready: Boolean(currentPhoto),
    homeWallpaperRevision,
    canRotate,
    rotatePhoto,
    selectPhoto,
    layer: (
      <div ref={wallpaperRef} className="reader-layout__wallpaper" data-viewport-fixed={mobile || undefined} aria-hidden="true">
      <AnimatePresence initial={false} key={user?.id ?? "guest"}>
        {photos.map(url => url && (
          <motion.img
            key={url}
            alt=""
            src={url}
            decoding="async"
            fetchPriority={preview && url === original && finishedPreview === preview && currentPhoto === preview ? "low" : "high"}
            className="reader-layout__wallpaper-image"
            initial={false}
            animate={{ opacity: url === currentPhoto ? 1 : 0 }}
            exit={reduceMotion ? undefined : { opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.35, ease: "easeOut" }}
            onLoad={event => {
              if (url === nextPhoto) {
                setLoadedPhoto({ accountId: user?.id, url, topColor: mobile ? wallpaperTopColor(event.currentTarget) : undefined });
                if (url === preview) setFinishedPreview(preview);
              }
            }}
            onError={() => { if (url === nextPhoto && url === preview) setFinishedPreview(preview); }}
          />
        ))}
      </AnimatePresence>
      </div>
    ),
  };
}
