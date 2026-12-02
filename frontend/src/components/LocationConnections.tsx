import { useRef, useState, type FormEvent } from "react";
import { canKeepFolder, sourceLabels, type LibrarySource, type SourceKind } from "../services/personalLibrary";
import { AppIcon } from "./AppIcon";
import { DropboxLocation } from "./DropboxLocation";
import { SftpLocation } from "./SftpLocation";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./LocationConnections.css";

type FolderChoice = { kind: "local" | "dropbox"; source?: LibrarySource };
type VPSChoice = { source?: LibrarySource };
const sourceIcon = { local: "books-vertical", dropbox: "dropbox", vps: "settings" } as const;

export function LocationConnections() {
  const { library, snapshot: { preferences, status } } = usePersonalLibrary();
  const input = useRef<HTMLInputElement>(null);
  const folderChoice = useRef<FolderChoice>(null);
  const [vps, setVps] = useState<VPSChoice>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keepFolder = canKeepFolder();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) {
        setError(cause instanceof Error ? cause.message : "Couldn’t connect this folder.");
      }
      return false;
    } finally {
      setBusy(false);
    }
    return true;
  }

  function choose(kind: SourceKind, source?: LibrarySource) {
    setError("");
    if (kind === "vps") {
      setVps({ source });
    } else if (keepFolder) {
      void run(() => library.pickFolder(kind, source));
    } else {
      folderChoice.current = { kind, source };
      input.current?.click();
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(() => library.connectVPS(
      String(data.get("url")), String(data.get("label")), String(data.get("username")), String(data.get("password")), vps?.source,
    )).then((saved) => { if (saved) setVps(undefined); });
  }

  function connected(kinds: SourceKind[]) {
    return preferences.sources.map((source) => {
      const kind = source.kind;
      if (kind === "sftp" || kind === "dropbox-cloud" || !kinds.includes(kind)) return null;
      const state = status[source.id]?.state ?? "disconnected";
      return (
        <div className="profile-source" key={source.id}>
          <AppIcon name={sourceIcon[kind]} size={18} />
          <div className="profile-source__name">
            <strong>{source.name}</strong>
            <small>{status[source.id]?.error ?? (state === "ready" ? sourceLabels[kind] : state === "scanning" ? "Scanning…" : "Reconnect to open files")}</small>
          </div>
          {state === "ready" && <button type="button" disabled={busy} onClick={() => void run(() => library.refresh(source))}
            aria-label={"Refresh " + source.name}><AppIcon name="retry" size={16} /></button>}
          {state !== "scanning" && <button type="button" disabled={busy} onClick={() => choose(kind, source)}
            aria-label={"Reconnect " + source.name}><AppIcon name="edit" size={16} /></button>}
          <button type="button" disabled={busy} onClick={() => void run(() => library.disconnect(source))}
            aria-label={"Disconnect " + source.name}><AppIcon name="close" size={16} /></button>
        </div>
      );
    });
  }

  return (
    <div className="location-connections">
      <section>
        <h3>OAuth</h3>
        <DropboxLocation />
      </section>
      <section>
        <h3>Device access</h3>
        <div className="profile-drawer__group">
          {connected(["local", "dropbox"])}
          {(["local", "dropbox"] as const).map((kind) => (
            <button type="button" key={kind} disabled={busy} onClick={() => choose(kind)}>
              <AppIcon name={sourceIcon[kind]} size={18} />{sourceLabels[kind]}
            </button>
          ))}
        </div>
        <p className="profile-drawer__note">Choose a local folder or a volume already mounted in your system file picker.
          {!keepFolder && " Select it again after reloading."}</p>
      </section>
      <section>
        <h3>WebDAV</h3>
        {vps ? (
          <form className="profile-drawer__group profile-drawer__vps" onSubmit={connect}>
            <label>Folder label<input name="label" defaultValue={vps.source?.name} placeholder="Optional" /></label>
            <label>HTTPS WebDAV folder URL<input name="url" type="url" required defaultValue={vps.source?.address} placeholder="https://example.com/books/" /></label>
            <label>Username<input name="username" autoCapitalize="none" autoComplete="off" /></label>
            <label>Password<input name="password" type="password" autoComplete="off" /></label>
            <p className="profile-drawer__note">Use the final HTTPS WebDAV URL. The server must allow this site in CORS. Credentials stay in this tab.</p>
            <div>
              <button type="button" disabled={busy} onClick={() => { setVps(undefined); setError(""); }}>Cancel</button>
              <button type="submit" disabled={busy}>{busy ? "Connecting…" : "Connect"}</button>
            </div>
          </form>
        ) : (
          <div className="profile-drawer__group">
            {connected(["vps"])}
            <button type="button" disabled={busy} onClick={() => choose("vps")}>
              <AppIcon name="settings" size={18} />Add WebDAV folder
            </button>
          </div>
        )}
      </section>
      <section>
        <h3>SFTP</h3>
        <SftpLocation />
      </section>
      <input type="file" ref={(element) => {
        input.current = element;
        element?.setAttribute("webkitdirectory", "");
      }} multiple hidden onChange={(event) => {
        const files = event.currentTarget.files;
        const choice = folderChoice.current;
        if (files?.length && choice) void run(() => library.useFiles(choice.kind, files, choice.source));
        event.currentTarget.value = "";
      }} />
      {busy && !vps && <p role="status">Scanning folder…</p>}
      {error && <p className="profile-drawer__error" role="alert">{error}</p>}
    </div>
  );
}
