import { useState, type FormEvent } from "react";
import { personalAPI } from "../services/personalCatalogue";
import type { LibrarySource } from "../services/personalLibrary";
import { AppIcon } from "./AppIcon";
import { usePersonalLibrary } from "./PersonalLibraryContext";

export function SftpLocation() {
  const { library, snapshot } = usePersonalLibrary();
  const connection = snapshot.sftp;
  const [setup, setSetup] = useState<{ existing?: LibrarySource }>();
  const [auth, setAuth] = useState<"password" | "key">("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function start(existing?: LibrarySource) {
    setError("");
    setAuth("password");
    setSetup({ existing });
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t access the SFTP location."); }
    finally { setBusy(false); }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    const existing = setup?.existing;
    void run(async () => {
      const { source } = await personalAPI<{ source: LibrarySource }>("/api/sftp", {
        method: "POST",
        body: JSON.stringify({
          ...input,
          ...(existing && { sourceId: existing.id, serverId: existing.serverId, directory: existing.address ?? "" }),
        }),
        timeoutMs: 50_000,
      });
      setSetup(undefined);
      await library.loadSftp({ refreshId: source.id });
    });
  }

  return (
    <>
      {!connection?.servers.length && !snapshot.sftpError && (
        <p className="profile-drawer__note">{connection
          ? "A Plato administrator needs to configure an SFTP server."
          : "Checking SFTP availability…"}</p>
      )}
      {!!connection?.sources.length && (
        <div className="profile-drawer__group">
          {connection.sources.map((source) => {
            const status = snapshot.status[source.id];
            const server = connection.servers.find((entry) => entry.id === source.serverId);
            return (
              <div className="profile-source" key={source.id}>
                <AppIcon name="settings" size={18} />
                <div className="profile-source__name">
                  <strong>{source.name}</strong>
                  <small>{status?.error ?? (status?.state === "scanning" ? "Scanning…" : (server?.label ?? "Server unavailable") + " · " + source.address)}</small>
                </div>
                <button type="button" disabled={busy || !server || status?.state === "scanning"}
                  aria-label={"Refresh " + source.name} onClick={() => void run(() => library.loadSftp({ refreshId: source.id }))}>
                  <AppIcon name="retry" size={16} />
                </button>
                <button type="button" disabled={busy || !server || status?.state === "scanning"}
                  aria-label={"Reconnect " + source.name} onClick={() => start(source)}>
                  <AppIcon name="edit" size={16} />
                </button>
                <button type="button" disabled={busy} aria-label={"Disconnect " + source.name}
                  onClick={() => void run(async () => {
                    await personalAPI("/api/sftp/" + encodeURIComponent(source.id), { method: "DELETE" });
                    await library.loadSftp();
                  })}>
                  <AppIcon name="close" size={16} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {!!connection?.servers.length && (
        setup ? (
          <form key={setup.existing?.id ?? "new"} className="profile-drawer__group location-login" onSubmit={connect}>
            <label>Server
              <select name="serverId" required disabled={Boolean(setup.existing) || busy} defaultValue={setup.existing?.serverId ?? ""}>
                <option value="" disabled>Choose a server</option>
                {connection.servers.map((server) => <option key={server.id} value={server.id}>{server.label}</option>)}
              </select>
            </label>
            <label>Folder label<input name="name" maxLength={100} defaultValue={setup.existing?.name} placeholder="Optional" /></label>
            <label>Directory within library root
              <input name="directory" defaultValue={setup.existing?.address} disabled={Boolean(setup.existing) || busy} placeholder="Optional, for example Books" />
            </label>
            <label>Username<input name="username" autoCapitalize="none" autoComplete="off" required maxLength={128} /></label>
            <label>Sign in with
              <select value={auth} disabled={busy} onChange={(event) => setAuth(event.currentTarget.value as "password" | "key")}>
                <option value="password">Password</option>
                <option value="key">SSH private key</option>
              </select>
            </label>
            {auth === "password" ? (
              <label>Password<input name="password" type="password" autoComplete="off" required /></label>
            ) : (
              <>
                <label>SSH private key<textarea name="privateKey" className="location-login__key" rows={4} spellCheck={false} autoComplete="off" required /></label>
                <label>Key passphrase<input name="passphrase" type="password" autoComplete="off" /></label>
              </>
            )}
            <div className="location-connect__actions">
              <button type="button" disabled={busy} onClick={() => setSetup(undefined)}>Cancel</button>
              <button type="submit" disabled={busy}>{busy ? "Connecting…" : "Connect"}</button>
            </div>
          </form>
        ) : (
          <div className="profile-drawer__group">
            <button type="button" disabled={busy} onClick={() => start()}>
              <AppIcon name="settings" size={18} />Add SFTP folder
            </button>
          </div>
        )
      )}
      {(error || snapshot.sftpError) && <p className="profile-drawer__error" role="alert">{error || snapshot.sftpError}</p>}
    </>
  );
}
