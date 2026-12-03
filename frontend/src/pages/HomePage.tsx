import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../components/AuthContext";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { usePersonalWallpapers } from "../hooks/usePersonalWallpapers";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { readGuestActivity } from "../services/guestActivity";
import { findCatalogueWork } from "../services/personalCatalogue";
import { itemKey, personalBookLink } from "../services/personalLibrary";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import "./LoginPage.css";

export function HomePage({ mobile }: { mobile: boolean }) {
  const { user } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const [hosted, setHosted] = useState<{ images: string[]; index: number }>();
  const [photoOffset, setPhotoOffset] = useState(0);
  const [resumeError, setResumeError] = useState("");
  const [resuming, setResuming] = useState(false);
  const photos = snapshot.items.filter(({ mime }) => mime === "image/png");
  const showNewest = useCallback(() => setPhotoOffset(0), []);
  const uploaded = usePersonalWallpapers(user?.id, showNewest);
  const photoCount = uploaded.length + photos.length;
  const photoIndex = photoCount ? photoOffset % photoCount : 0;
  const uploadedPhoto = usePersonalImage(uploaded[photoIndex]);
  const personalPhoto = usePersonalMedia(photos[photoIndex - uploaded.length]);
  const lastGuestWork = user ? undefined : readGuestActivity()
    .filter(({ openedAt }) => openedAt)
    .sort((left, right) => (right.openedAt ?? "").localeCompare(left.openedAt ?? ""))[0];

  useEffect(() => {
    if (photoCount) return;
    const controller = new AbortController();
    void request("/api/screensavers", { signal: controller.signal })
      .then((response) => readJsonSafe<{ images?: string[]; index?: number }>(response))
      .then((data) => {
        if (!controller.signal.aborted && data?.images) setHosted({ images: data.images, index: data.index ?? 0 });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [photoCount]);

  useEffect(() => {
    if (photoCount < 2) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setPhotoOffset((offset) => offset + 1);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [photoCount]);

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

  const legacyPhoto = !photoCount && hosted?.images[(hosted.index + photoOffset) % hosted.images.length];
  const photo = uploadedPhoto ?? personalPhoto?.url ?? (legacyPhoto ? resolveApiUrl(legacyPhoto) : undefined);
  return (
    <div className="reader-home">
      {photo && <img alt="" src={photo} className="reader-home__background" />}
      {(mobile || photoCount > 1) && (
        <button type="button" className="reader-home__photo-button" aria-label="Refresh photo background"
          onClick={() => setPhotoOffset((offset) => offset + 1)} />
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
