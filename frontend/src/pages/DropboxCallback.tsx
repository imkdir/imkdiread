import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { personalAPI } from "../services/personalCatalogue";

export function DropboxCallback() {
  const { library } = usePersonalLibrary();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useState(() => new URLSearchParams(location.search));
  const pending = useRef<Promise<unknown>>(null);

  useEffect(() => {
    let active = true;
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state || params.has("error")) {
      navigate("/library?view=locations&manage=1", { replace: true, state: { dropboxError: "Dropbox authorization was cancelled or incomplete." } });
      return;
    }
    if (!pending.current) {
      window.history.replaceState(window.history.state, "", location.pathname);
      pending.current = personalAPI("/api/dropbox/finish", {
        method: "POST", body: JSON.stringify({ code, state }), timeoutMs: 30_000,
      });
    }
    void pending.current.then(() => {
      if (!active) return;
      void library.loadDropbox();
      navigate("/library?view=locations&manage=1", { replace: true });
    }).catch((error: unknown) => {
      if (active) navigate("/library?view=locations&manage=1", {
        replace: true, state: { dropboxError: error instanceof Error ? error.message : "Couldn’t connect Dropbox." },
      });
    });
    return () => { active = false; };
  }, [library, location.pathname, navigate, params]);

  return <p role="status">Connecting your Dropbox account…</p>;
}
