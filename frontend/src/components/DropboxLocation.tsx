import { useState } from "react";
import { AppIcon } from "./AppIcon";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { personalAPI } from "../services/personalCatalogue";
import { DropboxFileIcon } from "./FinderButton";

interface FolderPage {
  folders: { name: string; path: string }[];
  cursor: string | null;
}

export function DropboxLocation() {
  const { library, snapshot } = usePersonalLibrary();
  const dropbox = snapshot.dropbox;
  const [folder, setFolder] = useState<{ path: string } & FolderPage>();
  const [busy, setBusy] = useState(false);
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

  function removeFolder() {
    void run(async () => {
      await personalAPI("/api/dropbox/folder", { method: "DELETE" });
      setFolder(undefined);
      await library.loadDropbox();
    });
  }

  const source = dropbox?.source;
  const status = source && snapshot.status[source.id];
  return (
    <section aria-label="Dropbox">
      <h3 aria-label="Dropbox"><DropboxFileIcon /></h3>
      <button className="location-connections__add" type="button" aria-label="Add Dropbox folder"
        disabled={busy || !dropbox?.configured} onClick={() => {
          if (dropbox?.connected) browse("");
          else authorize();
        }}>Add</button>
      {folder ? (
        <div className="profile-drawer__group location-folder-picker">
          <p>{folder.path || "Dropbox"}</p>
          {folder.path && <button type="button" disabled={busy} onClick={() => browse(folder.path.slice(0, folder.path.lastIndexOf("/")))}>Parent folder</button>}
          {folder.folders.map((item) => (
            <button type="button" key={item.path} disabled={busy} onClick={() => browse(item.path)}>
              <AppIcon name="folder" size={16} />{item.name}
            </button>
          ))}
          {folder.cursor && <button type="button" disabled={busy} onClick={() => browse(folder.path, folder.cursor ?? undefined)}>More folders</button>}
          <div className="location-folder-picker__actions">
            <button type="button" disabled={busy} onClick={() => setFolder(undefined)}>Cancel</button>
            <button type="button" disabled={busy} onClick={() => choose(folder.path)}>Use this folder</button>
          </div>
        </div>
      ) : source && (
        <div className="profile-source">
          <AppIcon name="folder" size={19} />
          <div className="profile-source__name">
            <strong>{source.name}</strong>
            {status?.state === "scanning" && <small>Scanning…</small>}
          </div>
          <button type="button" disabled={busy || status?.state === "scanning"}
            aria-label={"Refresh " + source.name} title="Refresh"
            onClick={() => void run(() => library.loadDropbox())}><AppIcon name="retry" size={16} /></button>
          <button type="button" disabled={busy} aria-label={"Remove " + source.name} title="Remove"
            onClick={removeFolder}><AppIcon name="minus-circle" size={17} /></button>
        </div>
      )}
      {dropbox && !dropbox.configured && <p className="profile-drawer__note">Dropbox isn’t configured.</p>}
      {(error || snapshot.dropboxError) && <p className="profile-drawer__error" role="alert">{error || snapshot.dropboxError}</p>}
    </section>
  );
}
