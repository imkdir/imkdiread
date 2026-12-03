import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../components/AuthContext";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import {
  getUploadedPreviewFile,
  onHomeWallpaperSelected,
  usePersonalWallpapers,
} from "../hooks/usePersonalWallpapers";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { readGuestActivity } from "../services/guestActivity";
import { findCatalogueWork } from "../services/personalCatalogue";
import { itemKey, personalBookLink, type LibraryItem } from "../services/personalLibrary";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import "./LoginPage.css";

type AlbumEntry = {
  key: string;
  source?: string | File;
  item?: LibraryItem;
};

export function HomePage({ mobile }: { mobile: boolean }) {
  const { user } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const [hosted, setHosted] = useState<{ images: string[]; index: number }>();
  const [photoOffset, setPhotoOffset] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [resumeError, setResumeError] = useState("");
  const [resuming, setResuming] = useState(false);

  const locationPhotos = snapshot.items.filter(({ media }) => media === "image");
  const showNewest = useCallback(() => {
    setSelectedKey(null);
    setPhotoOffset(0);
  }, []);
  const { images: uploaded, builtinImages } = usePersonalWallpapers(user?.id, showNewest);

  const albumPhotos: AlbumEntry[] = user ? [
    ...uploaded.map((url) => ({ key: url, source: getUploadedPreviewFile(url) ?? url })),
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

  useEffect(() => onHomeWallpaperSelected((key) => setSelectedKey(key)), []);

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
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setSelectedKey(null);
        setPhotoOffset((offset) => (activeIndex >= 0 ? activeIndex : offset) + 1);
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [user, photoCount, hosted?.images.length, selectedKey, activeIndex]);

  function rotatePhoto() {
    setSelectedKey(null);
    setPhotoOffset((offset) => (activeIndex >= 0 ? activeIndex : offset) + 1);
  }

  async function resume() {
    setResumeError("");
    if (user) {
      const records = snapshot.preferences.reading;
      const books = snapshot.items.filter((item) => item.media === "pdf" && records[itemKey(item.sourceId, item.path)]);
      books.sort((a, b) => records[itemKey(b.sourceId, b.path)].openedAt.localeCompare(records[itemKey(a.sourceId, a.path)].openedAt));
      for (const book of books) {
        const work = findCatalogueWork(snapshot.catalogue, book);
        if (work) {
          navigate(personalBookLink(work.id, book));
          return;
        }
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
        throw new Error(getApiErrorMessage(data, "Could not open your library."));
      }
      if (data.workId) navigate("/work/" + encodeURIComponent(data.workId));
    } catch (error) {
      setResumeError(error instanceof Error ? error.message : "Could not open your library.");
    } finally {
      setResuming(false);
    }
  }

  const legacyPhoto = !user && hosted?.images.length
    ? hosted.images[(hosted.index + photoOffset) % hosted.images.length]
    : undefined;
  const photo = uploadedPhoto ?? personalPhoto?.url ?? (legacyPhoto ? resolveApiUrl(legacyPhoto) : undefined);
  const canRotate = user ? photoCount > 1 : mobile || (hosted?.images.length ?? 0) > 1;

  return (
    <div className="reader-home">
      <AnimatePresence initial={false}>
        {photo && (
          <motion.img
            key={photo}
            alt=""
            src={photo}
            className="reader-home__background"
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduceMotion ? undefined : { opacity: 0 }}
            transition={{ duration: 0.35, ease: "easeOut" }}
          />
        )}
      </AnimatePresence>
      {canRotate && (
        <button type="button" className="reader-home__photo-button" aria-label="Refresh photo background"
          onClick={rotatePhoto} />
      )}
      {(user || (!mobile && lastGuestWork)) && (
        <div className="reader-home__resume-group">
          {resumeError && <p role="alert" className="reader-home__resume-error">{resumeError}</p>}
          <button type="button" className="reader-home__resume" onClick={() => void resume()} disabled={resuming}>
            {resuming ? "Opening your book…" : "Resume reading"}
          </button>
        </div>
      )}
    </div>
  );
}
