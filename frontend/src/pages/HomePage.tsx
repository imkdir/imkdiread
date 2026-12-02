import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../components/AuthContext";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { readGuestActivity } from "../services/guestActivity";
import { itemKey, personalBookLink } from "../services/personalLibrary";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { showToast } from "../utils/toast";
import "./LoginPage.css";

export function HomePage({ mobile }: { mobile: boolean }) {
  const { user } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const [hosted, setHosted] = useState<{ images: string[]; index: number }>();
  const [photoOffset, setPhotoOffset] = useState(0);
  const [resuming, setResuming] = useState(false);
  const hasSources = snapshot.preferences.sources.length > 0 || Boolean(snapshot.dropbox?.source);
  const photos = snapshot.items.filter(({ media }) => media === "image");
  const personalPhoto = usePersonalMedia(photos[photoOffset % photos.length]);
  const lastGuestWork = user ? undefined : readGuestActivity()
    .filter(({ openedAt }) => openedAt)
    .sort((left, right) => (right.openedAt ?? "").localeCompare(left.openedAt ?? ""))[0];

  useEffect(() => {
    if (hasSources) return;
    const controller = new AbortController();
    void request("/api/screensavers", { signal: controller.signal })
      .then((response) => readJsonSafe<{ images?: string[]; index?: number }>(response))
      .then((data) => {
        if (!controller.signal.aborted && data?.images) setHosted({ images: data.images, index: data.index ?? 0 });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [hasSources]);

  async function resume() {
    if (hasSources) {
      const records = snapshot.preferences.reading;
      const books = snapshot.items.filter((item) => item.media === "pdf" && records[itemKey(item.sourceId, item.path)]);
      books.sort((a, b) => records[itemKey(b.sourceId, b.path)].openedAt.localeCompare(records[itemKey(a.sourceId, a.path)].openedAt));
      navigate(books[0] ? personalBookLink(books[0]) : "/library");
      return;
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
      showToast(error instanceof Error ? error.message : "Could not open your library.", { tone: "error" });
    } finally {
      setResuming(false);
    }
  }

  const legacyPhoto = !hasSources && hosted?.images[(hosted.index + photoOffset) % hosted.images.length];
  const photo = personalPhoto?.url ?? (legacyPhoto ? resolveApiUrl(legacyPhoto) : undefined);
  return (
    <div className="reader-home">
      {photo && <img alt="" src={photo} className="reader-home__background" />}
      {(mobile || photos.length > 1) && (
        <button type="button" className="reader-home__photo-button" aria-label="Refresh photo background"
          onClick={() => setPhotoOffset((offset) => offset + 1)} />
      )}
      {(user || (!mobile && lastGuestWork)) && (
        <button type="button" className="reader-home__resume" onClick={() => void resume()} disabled={resuming}>
          {resuming ? "Opening your book…" : hasSources && !Object.keys(snapshot.preferences.reading).length ? "Open Catalogue" : "Resume reading"}
        </button>
      )}
    </div>
  );
}
