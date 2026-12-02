import { useRef, useState } from "react";
import { canKeepFolder, type LibrarySource } from "../services/personalLibrary";
import { AppIcon } from "./AppIcon";
import { DropboxLocation } from "./DropboxLocation";
import { FinderIcon } from "./FinderButton";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./LocationConnections.css";

export function LocationConnections() {
  const { library, snapshot: { preferences, status } } = usePersonalLibrary();
  const input = useRef<HTMLInputElement>(null);
  const chosenSource = useRef<LibrarySource | undefined>(undefined);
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
        setError(cause instanceof Error ? cause.message : "Couldn’t open this folder.");
      }
    } finally {
      setBusy(false);
    }
  }

  function choose(source?: LibrarySource) {
    setError("");
    const kind = source?.kind === "dropbox" ? "dropbox" : "local";
    if (keepFolder) void run(() => library.pickFolder(kind, source));
    else {
      chosenSource.current = source;
      input.current?.click();
    }
  }

  return (
    <div className="location-connections">
      <DropboxLocation />
      <section aria-label="Finder">
        <h3 aria-label="Finder"><FinderIcon /></h3>
        <button className="location-connections__add" type="button" disabled={busy} onClick={() => choose()} aria-label="Add Finder folder">Add</button>
        {preferences.sources.map((source) => {
          const state = status[source.id];
          const ready = state?.state === "ready";
          return (
            <div className="profile-source" key={source.id}>
              <AppIcon name="folder" size={19} />
              <div className="profile-source__name">
                <strong>{source.name}</strong>
                {state?.error ? <small>{state.error}</small> :
                  state?.state === "scanning" ? <small>Scanning…</small> : null}
              </div>
              <button type="button" disabled={busy || state?.state === "scanning"}
                onClick={() => ready ? void run(() => library.refresh(source)) : choose(source)}
                aria-label={"Refresh " + source.name} title={ready ? "Refresh" : "Reconnect and refresh"}><AppIcon name="retry" size={16} /></button>
              <button type="button" disabled={busy} onClick={() => void run(() => library.disconnect(source))}
                aria-label={"Remove " + source.name} title="Remove"><AppIcon name="minus-circle" size={17} /></button>
            </div>
          );
        })}
        <input type="file" ref={(element) => {
          input.current = element;
          element?.setAttribute("webkitdirectory", "");
        }} multiple hidden onChange={(event) => {
          const files = event.currentTarget.files;
          const source = chosenSource.current;
          chosenSource.current = undefined;
          if (files?.length) void run(() => library.useFiles(source?.kind === "dropbox" ? "dropbox" : "local", files, source));
          event.currentTarget.value = "";
        }} />
        {error && <p className="profile-drawer__error" role="alert">{error}</p>}
      </section>
    </div>
  );
}
