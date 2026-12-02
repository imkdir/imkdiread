import { useState } from "react";
import { AppIcon } from "./AppIcon";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { personalAPI } from "../services/personalCatalogue";
import "./DropboxLocation.css";

interface FolderPage {
  folders: { name: string; path: string }[];
  cursor: string | null;
}

export function DropboxLocation() {
  const { library, snapshot } = usePersonalLibrary();
  const dropbox = snapshot.dropbox;
  const [folder, setFolder] = useState<{ path: string } & FolderPage>();
  const [busy, setBusy] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t access Dropbox."); }
    finally { setBusy(false); }
  }

  function authorize() {
    void run(async () => {
      const { url } = await personalAPI<{ url: string }>("/api/dropbox/connect", { method: "POST" });
      window.location.assign(url);
    });
  }

  function browse(path: string, cursor?: string) {
    void run(async () => {
      const params = new URLSearchParams({ path });
      if (cursor) params.set("cursor", cursor);
      const page = await personalAPI<FolderPage>("/api/dropbox/folders?" + params, { timeoutMs: 35_000 });
      setFolder((previous) => ({
        path, cursor: page.cursor,
        folders: cursor && previous?.path === path ? [...previous.folders, ...page.folders] : page.folders,
      }));
    });
  }

  function choose(path: string) {
    void run(async () => {
      await personalAPI("/api/dropbox/folder", { method: "PUT", body: JSON.stringify({ path }), timeoutMs: 35_000 });
      setFolder(undefined);
      await library.loadDropbox();
    });
  }

  function disconnect() {
    void run(async () => {
      const result = await personalAPI<{ revoked: boolean }>("/api/dropbox", { method: "DELETE", timeoutMs: 45_000 });
      setDisconnecting(false);
      setFolder(undefined);
      await library.loadDropbox();
      if (!result.revoked) setError("Dropbox was disconnected in Plato. You can review the grant in your Dropbox account settings.");
    });
  }

  const source = dropbox?.source;
  const status = source && snapshot.status[source.id];
  return (
    <section className="dropbox-location" aria-label="Dropbox account">
      <div className="dropbox-location__heading"><AppIcon name="dropbox" size={22} /><strong>Dropbox account</strong></div>
      {!dropbox || !dropbox.configured ? (
        <p>{snapshot.dropboxError || (dropbox ? "Dropbox account access needs to be configured on this Plato server." : "Checking Dropbox availability…")}</p>
      ) : !dropbox.connected ? (
        <button type="button" disabled={busy} onClick={authorize}>Connect Dropbox</button>
      ) : folder ? (
        <div className="dropbox-location__folder">
          <p>{folder.path || "Dropbox"}</p>
          {folder.path && <button type="button" disabled={busy} onClick={() => browse(folder.path.slice(0, folder.path.lastIndexOf("/")))}>Parent folder</button>}
          {folder.folders.map((item) => (
            <button type="button" key={item.path} disabled={busy} onClick={() => browse(item.path)}>{item.name}</button>
          ))}
          {folder.cursor && <button type="button" disabled={busy} onClick={() => browse(folder.path, folder.cursor ?? undefined)}>More folders</button>}
          <div className="dropbox-location__actions">
            <button type="button" disabled={busy} onClick={() => setFolder(undefined)}>Cancel</button>
            <button type="button" disabled={busy} onClick={() => choose(folder.path)}>Use this folder</button>
          </div>
        </div>
      ) : (
        <>
          <p>{source?.address || "Choose which Dropbox folder to show in Plato."}</p>
          {!disconnecting && (
            <div className="dropbox-location__actions">
              <button type="button" disabled={busy} onClick={() => browse(source?.address === "/" ? "" : source?.address ?? "")}>
                {source ? "Change folder" : "Choose folder"}
              </button>
              {source && (
                <button type="button" disabled={busy} aria-label="Refresh Dropbox" onClick={() => void run(() => library.loadDropbox())}>
                  <AppIcon name="retry" size={16} />
                </button>
              )}
              {(error || snapshot.dropboxError) && <button type="button" disabled={busy} onClick={authorize}>Reconnect</button>}
              <button type="button" disabled={busy} onClick={() => setDisconnecting(true)}>Disconnect</button>
            </div>
          )}
          {disconnecting && (
            <div className="dropbox-location__actions">
              <button type="button" disabled={busy} onClick={() => setDisconnecting(false)}>Cancel</button>
              <button type="button" disabled={busy} onClick={disconnect}>Disconnect Dropbox</button>
            </div>
          )}
        </>
      )}
      {(busy || status?.state === "scanning") && <p role="status">{status?.state === "scanning" ? "Scanning Dropbox…" : "Working…"}</p>}
      {dropbox?.configured && (error || snapshot.dropboxError) && <p role="alert">{error || snapshot.dropboxError}</p>}
    </section>
  );
}
