import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { SplashPage } from "../components/SplashPage";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

export function HomePage() {
  const navigate = useNavigate();
  const { key } = useLocation();
  const [status, setStatus] = useState<"loading" | "empty" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");

    async function resume() {
      try {
        const response = await request("/api/reader/home", { signal: controller.signal });
        const data = await readJsonSafe<{ workId?: string | null; error?: string }>(response);
        if (controller.signal.aborted) return;
        if (!response.ok || !data) {
          throw new Error(getApiErrorMessage(data, "Could not open your library."));
        }
        if (data.workId) {
          navigate("/work/" + encodeURIComponent(data.workId), { replace: true });
        } else {
          setStatus("empty");
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Failed to open the home book:", error);
          setStatus("error");
        }
      }
    }

    void resume();
    return () => controller.abort();
  }, [attempt, key, navigate]);

  if (status === "empty") return <SplashPage />;

  return (
    <div style={{ padding: 24 }}>
      <p role="status">{status === "error" ? "Could not open a book." : "Opening your book…"}</p>
      {status === "error" && <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>}
    </div>
  );
}
