import { useRef, useState } from "react";
import { canKeepFolder, type LibrarySource } from "../services/personalLibrary";
import {
  SkeletonLine, SkeletonStatus,
  PanelGroupedTable,
  PanelPlaceholderCell,
  PanelSection,
  PanelSectionAction,
  PanelSectionHeader,
  PanelTableCell,
  PanelTableCellAction,
} from "../ui/panel";
import { DropboxLocation } from "./DropboxLocation";
import { FinderIcon } from "./FinderButton";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./LocationConnections.css";

export function LocationConnections({ onBrowseDropbox }: { onBrowseDropbox: () => void }) {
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
      <DropboxLocation onBrowse={onBrowseDropbox} />
      <PanelSection aria-label="On My Mac">
        <PanelSectionHeader
          title={<><FinderIcon size="calc(28px - 4pt)" /><span>On My Mac</span></>}
          action={
            <PanelSectionAction
              variant="icon"
              icon="folder-add"
              title="Add"
              disabled={busy}
              aria-label="Add folder on my Mac"
              onClick={() => choose()}
            />
          }
        />
        <PanelGroupedTable>
          {preferences.sources.length > 0 ? preferences.sources.map((source) => {
            const state = status[source.id];
            const checking = !state || state.state === "checking" || state.state === "scanning";
            const chooseAgain = state?.state === "choose" || (!keepFolder && state?.state !== "ready");
            const action = chooseAgain ? "Choose folder again" : state?.state === "permission" ? "Allow folder access" : "Refresh";
            const subtitle = checking ? <><SkeletonStatus label={`${state?.state === "scanning" ? "Scanning" : "Checking access to"} ${source.name}`} /><SkeletonLine width="12ch" /></>
              : state.state === "permission" ? "Allow folder access."
              : state.state === "choose" ? state.notice ?? "Choose folder again."
              : state.error ?? (state.state === "ready" && state.pdfCount !== undefined ? `${state.pdfCount} ${state.pdfCount === 1 ? "PDF" : "PDFs"}${state.notice ? ` · ${state.notice}` : !keepFolder ? " · Available in this tab" : ""}` : state.notice);
            return (
              <PanelTableCell
                key={source.id}
                layout="stack"
                icon="folder"
                iconSize={19}
                title={source.name}
                subtitle={subtitle}
                subtitleTone={state?.error ? "danger" : undefined}
                actions={
                  <>
                    <PanelTableCellAction
                      icon="retry"
                      disabled={busy || checking}
                      onClick={() => chooseAgain ? choose(source) : void run(() => library.refresh(source))}
                      aria-label={action + " · " + source.name}
                      title={chooseAgain ? "Choose folder" : state?.state === "permission" ? "Allow access" : "Refresh"}
                    />
                    <PanelTableCellAction
                      icon="minus-circle"
                      tone="danger"
                      disabled={busy}
                      onClick={() => void run(() => library.disconnect(source))}
                      aria-label={"Remove " + source.name}
                      title="Remove"
                    />
                  </>
                }
              />
            );
          }) : (
            <PanelPlaceholderCell icon={keepFolder ? undefined : "info-circle"}>
              {keepFolder
                ? "No folders added."
                : "No folders added. Access resets on reload in this browser."}
            </PanelPlaceholderCell>
          )}
        </PanelGroupedTable>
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
        {error && <p className="location-connections__error" role="alert">{error}</p>}
      </PanelSection>
    </div>
  );
}
