import { QueryLifecycle } from "../application/queryLifecycle";
import { isCurrentAccountScope } from "../application/accountScope";
import { useLayoutEffect, useRef, useState } from "react";
import { AppIcon } from "../components/AppIcon";
import { useLocation, useNavigate, useOutletContext } from "react-router-dom";
import { useAuth } from "../components/AuthContext";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import type { ReaderLayoutOutletContext } from "../components/ReaderLayout";
import { isReaderResumePath, type WallpaperHomeState } from "../services/readerResume";
import { readGuestActivity } from "../services/guestActivity";
import { discoverPersonalBook, mostRecentlyOpenedPersonalBook, personalBookLink } from "../services/personalLibrary";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import "./LoginPage.css";
import { QuoteNotesCanvas } from "../components/QuoteNotesCanvas";

export function HomePage({ mobile }: { mobile: boolean }) {
  const { user, scope } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const location = useLocation();
  const detour = location.state as Partial<WallpaperHomeState> | null;
  const { canRotateWallpaper, rotateWallpaper } = useOutletContext<ReaderLayoutOutletContext>();
  const [resumeError, setResumeError] = useState("");
  const [resuming, setResuming] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoveryError, setDiscoveryError] = useState("");
  const navigationQuery = useRef<QueryLifecycle<string | null> | null>(null);
  const quotesOpen = Boolean(user && new URLSearchParams(location.search).has("quotes"));
  useLayoutEffect(() => {
    setResuming(false);
    setResumeError("");
    setDiscovering(false);
    setDiscoveryError("");
    return () => { navigationQuery.current?.cancel(); navigationQuery.current = null; };
  }, [scope, location.key, quotesOpen]);
  const lastGuestWork = user ? undefined : readGuestActivity()
    .filter(({ openedAt }) => openedAt)
    .sort((left, right) => (right.openedAt ?? "").localeCompare(left.openedAt ?? ""))[0];

  function openRemote(mode: "resume" | "discover") {
    if (navigationQuery.current || !isCurrentAccountScope(scope) || quotesOpen) return;
    const isDiscovery = mode === "discover";
    const setPending = isDiscovery ? setDiscovering : setResuming;
    const setError = isDiscovery ? setDiscoveryError : setResumeError;
    const fallback = isDiscovery ? "Couldn’t find a book to discover." : "Couldn’t open book.";
    const query = new URLSearchParams();
    if (isDiscovery && lastGuestWork) query.set("exclude", lastGuestWork.workId);
    const path = isDiscovery ? `/api/reader/serendipity?${query}` : "/api/reader/home";
    const owner: QueryLifecycle<string | null> = new QueryLifecycle<string | null>({
      scope, key: path,
      isActive: () => navigationQuery.current === owner,
      retrieve: signal => requestBody(path, { signal }, async response => {
        const data = await readJsonSafe<{ workId?: string | null; error?: string }>(response);
        if (!response.ok || !data) throw new Error(getApiErrorMessage(data, fallback));
        if (isDiscovery && !data.workId) throw new Error("No readable books available.");
        return data.workId ?? null;
      }),
      publish: workId => { if (workId) navigate("/work/" + encodeURIComponent(workId)); },
      publishError: error => setError(error instanceof Error ? error.message : fallback),
      onSettled: () => { navigationQuery.current = null; setPending(false); },
    });
    navigationQuery.current = owner;
    setPending(true);
    void owner.load();
  }

  function resume() {
    if (navigationQuery.current || !isCurrentAccountScope(scope) || quotesOpen) return;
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
    openRemote("resume");
  }

  function discover() {
    if (navigationQuery.current || !isCurrentAccountScope(scope) || quotesOpen) return;
    setDiscoveryError("");
    const personal = user ? discoverPersonalBook(snapshot) : undefined;
    if (personal) {
      navigate(personalBookLink(personal.workId, personal.file));
      return;
    }
    openRemote("discover");
  }

  if (user && quotesOpen) {
    return <QuoteNotesCanvas key={user.id} onClose={() => navigate("/")} />;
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
          <span className="reader-home__discovery-announcement" role="status">{discoveryError}</span>
        </div>
      </div>
    </div>
  );
}
