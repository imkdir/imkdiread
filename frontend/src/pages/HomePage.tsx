import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../components/AuthContext";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import {
  getUploadedPreview,
  usePersonalWallpapers,
} from "../hooks/usePersonalWallpapers";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { isReaderResumePath, type WallpaperHomeState } from "../services/readerResume";
import { readGuestActivity } from "../services/guestActivity";
import { itemKey, mostRecentlyOpenedPersonalBook, personalBookLink, type LibraryItem } from "../services/personalLibrary";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import "./LoginPage.css";

type AlbumEntry = {
  key: string;
  source?: string | Blob;
  item?: LibraryItem;
};

export function HomePage({ mobile }: { mobile: boolean }) {
  const { user } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const location = useLocation();
  const detour = location.state as Partial<WallpaperHomeState> | null;
  const selectedWallpaper = user && detour?.wallpaperAccountId === user.id && typeof detour.wallpaperKey === "string" ? detour.wallpaperKey : null;
  const reduceMotion = useReducedMotion();
  const [hosted, setHosted] = useState<{ images: string[]; index: number }>();
  const [photoOffset, setPhotoOffset] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(selectedWallpaper);
  const [loadedPhoto, setLoadedPhoto] = useState<{ accountId?: string; url: string }>();
  const [resumeError, setResumeError] = useState("");
  const [resuming, setResuming] = useState(false);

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
  const lastGuestWork = user ? undefined : readGuestActivity()
    .filter(({ openedAt }) => openedAt)
    .sort((left, right) => (right.openedAt ?? "").localeCompare(left.openedAt ?? ""))[0];

  useEffect(() => { setSelectedKey(selectedWallpaper); }, [location.key, selectedWallpaper]);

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
    if (user ? photoCount < 2 : (hosted?.images.length ?? 0) < 2) return;
    // A manually selected wallpaper stays put for five minutes; tapping the
    // wallpaper resumes the normal one-minute rotation immediately.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setSelectedKey(null);
        setPhotoOffset((offset) => (activeIndex >= 0 ? activeIndex : offset) + 1);
      }
    }, selectedKey ? 300_000 : 60_000);
    return () => window.clearInterval(timer);
  }, [user, photoCount, hosted?.images.length, selectedKey, activeIndex]);

  function rotatePhoto() {
    setSelectedKey(null);
    setPhotoOffset((offset) => (activeIndex >= 0 ? activeIndex : offset) + 1);
  }

  async function resume() {
    setResumeError("");
    if (user) {
      if (detour?.wallpaperAccountId === user.id && isReaderResumePath(detour.wallpaperResume)) {
        navigate(detour.wallpaperResume);
        return;
      }
      const book = mostRecentlyOpenedPersonalBook(snapshot);
      if (book) {
        navigate(personalBookLink(book.workId, book.file));
        return;
      }
    }
    if (lastGuestWork) {
      navigate("/work/" + encodeURIComponent(lastGuestWork.workId));
      return;
    }
    setResuming(true);
    try {
      const response = await request("/api/reader/home");
      const data = await readJsonSafe<{ workId?: string | null; error?: string }>(response);
      if (!response.ok || !data) {
        throw new Error(getApiErrorMessage(data, "Couldn’t open book."));
      }
      if (data.workId) navigate("/work/" + encodeURIComponent(data.workId));
    } catch (error) {
      setResumeError(error instanceof Error ? error.message : "Couldn’t open book.");
    } finally {
      setResuming(false);
    }
  }

  const legacyPhoto = !user && hosted?.images.length
    ? hosted.images[(hosted.index + photoOffset) % hosted.images.length]
    : undefined;
  const photo = uploadedPhoto ?? personalPhoto?.url ?? (legacyPhoto ? resolveApiUrl(legacyPhoto) : undefined);
  const hasPhotos = user ? photoCount > 0 : Boolean(hosted?.images.length);
  const currentPhoto = hasPhotos && loadedPhoto?.accountId === user?.id ? loadedPhoto?.url : undefined;
  const photos = photo && photo !== currentPhoto ? [currentPhoto, photo] : [currentPhoto];
  const canRotate = user ? photoCount > 1 : mobile || (hosted?.images.length ?? 0) > 1;

  return (
    <div className="reader-home">
      <AnimatePresence initial={false} key={user?.id ?? "guest"}>
        {photos.map(url => url && (
          <motion.img
            key={url}
            alt=""
            src={url}
            decoding="async"
            fetchPriority="high"
            className="reader-home__background"
            initial={false}
            animate={{ opacity: url === currentPhoto ? 1 : 0 }}
            exit={reduceMotion ? undefined : { opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.35, ease: "easeOut" }}
            onLoad={() => { if (url === photo) setLoadedPhoto({ accountId: user?.id, url }); }}
          />
        ))}
      </AnimatePresence>
      {canRotate && (
        <button type="button" className="reader-home__photo-button" aria-label="Next photo"
          onClick={rotatePhoto} />
      )}
      {(user || (!mobile && lastGuestWork)) && (
        <div className="reader-home__resume-group">
          {resumeError && <p role="alert" className="reader-home__resume-error">{resumeError}</p>}
          <button type="button" className="reader-home__resume" onClick={() => void resume()} disabled={resuming}>
            {resuming ? "Opening book…" : "Resume reading"}
          </button>
        </div>
      )}
    </div>
  );
}
