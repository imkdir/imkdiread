import { useEffect, useRef, useState } from "react";
import { AppIcon } from "../components/AppIcon";
import { Link, useLocation, useNavigate, useOutletContext } from "react-router-dom";
import { useAuth } from "../components/AuthContext";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import type { ReaderLayoutOutletContext } from "../components/ReaderLayout";
import { isReaderResumePath, type WallpaperHomeState } from "../services/readerResume";
import { readGuestActivity } from "../services/guestActivity";
import { discoverPersonalBook, mostRecentlyOpenedPersonalBook, personalBookLink } from "../services/personalLibrary";
import { request, requestBody } from "../utils/APIClient";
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
  const [discovering, setDiscovering] = useState(false);
  const [discoveryError, setDiscoveryError] = useState("");
  const discoveryRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setDiscovering(false);
    setDiscoveryError("");
    return () => { discoveryRequest.current?.abort(); discoveryRequest.current = null; };
  }, [user?.id]);
  const lastGuestWork = user ? undefined : readGuestActivity()
    .filter(({ openedAt }) => openedAt)
    .sort((left, right) => (right.openedAt ?? "").localeCompare(left.openedAt ?? ""))[0];

  async function resume() {
    if (discoveryRequest.current) return;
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

  async function discover() {
    if (resuming || discoveryRequest.current) return;
    const controller = new AbortController();
    discoveryRequest.current = controller;
    setDiscovering(true);
    setDiscoveryError("");
    try {
      const personal = user ? discoverPersonalBook(snapshot) : undefined;
      if (personal) {
        navigate(personalBookLink(personal.workId, personal.file));
        return;
      }
      const query = new URLSearchParams();
      if (lastGuestWork) query.set("exclude", lastGuestWork.workId);
      const workId = await requestBody(`/api/reader/serendipity?${query}`, { signal: controller.signal }, async response => {
        const data = await readJsonSafe<{ workId?: string | null; error?: string }>(response);
        if (!response.ok || !data) throw new Error(getApiErrorMessage(data, "Couldn’t find a book to discover."));
        if (!data.workId) throw new Error("No readable books available.");
        return data.workId;
      });
      if (!controller.signal.aborted) navigate("/work/" + encodeURIComponent(workId));
    } catch (error) {
      if (!controller.signal.aborted) setDiscoveryError(error instanceof Error ? error.message : "Couldn’t find a book to discover.");
    } finally {
      if (discoveryRequest.current === controller) {
        discoveryRequest.current = null;
        setDiscovering(false);
      }
    }
  }

  return (
    <div className="reader-home">
      {canRotateWallpaper && (
        <button type="button" className="reader-home__photo-button" aria-label="Next photo"
          onClick={rotateWallpaper} />
      )}
      <div className="reader-home__resume-group">
        {resumeError && <p role="alert" className="reader-home__resume-error">{resumeError}</p>}
        <div className="reader-home__actions">
          {(user || (!mobile && lastGuestWork)) && (
            <button type="button" className="reader-home__resume" onClick={() => void resume()} disabled={resuming || discovering}>
              {resuming ? "Opening book…" : "Resume reading"}
            </button>
          )}
          <button type="button" className="reader-home__resume reader-home__icon-action reader-home__discover"
            data-discovering={discovering || undefined} data-failed={Boolean(discoveryError) || undefined}
            aria-label={discoveryError ? `Discover a book: ${discoveryError} Try again` : "Discover a book"}
            aria-busy={discovering} title={discoveryError || "Serendipity — discover a book"}
            disabled={resuming || discovering} onClick={() => void discover()}>
            <AppIcon name={discoveryError ? "retry" : "compass"} size={20} />
          </button>
          <Link to="/release-notes" className="reader-home__resume reader-home__icon-action"
            aria-label="Release notes" title="Release notes">
            <AppIcon name="list" size={20} />
          </Link>
          <span className="reader-home__discovery-announcement" role="status">{discoveryError}</span>
        </div>
      </div>
    </div>
  );
}
