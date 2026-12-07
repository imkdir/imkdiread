import { useState } from "react";
import { useLocation, useNavigate, useOutletContext } from "react-router-dom";
import { useAuth } from "../components/AuthContext";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import type { ReaderLayoutOutletContext } from "../components/ReaderLayout";
import { isReaderResumePath, type WallpaperHomeState } from "../services/readerResume";
import { readGuestActivity } from "../services/guestActivity";
import { mostRecentlyOpenedPersonalBook, personalBookLink } from "../services/personalLibrary";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import "./LoginPage.css";

export function HomePage({ mobile }: { mobile: boolean }) {
  const { user } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const location = useLocation();
  const detour = location.state as Partial<WallpaperHomeState> | null;
  const { canRotateWallpaper, rotateWallpaper } = useOutletContext<ReaderLayoutOutletContext>();
  const [resumeError, setResumeError] = useState("");
  const [resuming, setResuming] = useState(false);
  const lastGuestWork = user ? undefined : readGuestActivity()
    .filter(({ openedAt }) => openedAt)
    .sort((left, right) => (right.openedAt ?? "").localeCompare(left.openedAt ?? ""))[0];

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

  return (
    <div className="reader-home">
      {canRotateWallpaper && (
        <button type="button" className="reader-home__photo-button" aria-label="Next photo"
          onClick={rotateWallpaper} />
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
