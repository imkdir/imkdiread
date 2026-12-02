import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../components/AuthContext";
import { readGuestActivity } from "../services/guestActivity";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { showToast } from "../utils/toast";
import "./LoginPage.css";

export function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [photo, setPhoto] = useState<string>();
  const [resuming, setResuming] = useState(false);
  const lastGuestWork = user ? undefined : readGuestActivity()
    .filter(({ openedAt }) => openedAt)
    .sort((left, right) => (right.openedAt ?? "").localeCompare(left.openedAt ?? ""))[0];

  useEffect(() => {
    const controller = new AbortController();
    void request("/api/screensavers", { signal: controller.signal })
      .then((response) => readJsonSafe<{ images?: string[]; index?: number }>(response))
      .then((data) => {
        if (!controller.signal.aborted) setPhoto(data?.images?.[data.index ?? 0]);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  async function resume() {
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

  return (
    <div className="reader-home">
      {photo && <img alt="" src={resolveApiUrl(photo)} className="reader-home__background" />}
      {(user || lastGuestWork) && (
        <button type="button" className="reader-home__resume" onClick={() => void resume()} disabled={resuming}>
          {resuming ? "Opening your book…" : "Resume reading"}
        </button>
      )}
    </div>
  );
}
