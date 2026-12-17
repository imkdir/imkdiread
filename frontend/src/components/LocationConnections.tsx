import { useLayoutEffect, useRef, useState } from "react";
import { PanelConfirmation } from "../ui/panel/PanelConfirmation";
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

type FolderChoice = { source: LibrarySource; anchor: HTMLButtonElement };
type FolderDecision = FolderChoice & { resolve: (approved: boolean) => void };

export function LocationConnections({ onBrowseDropbox, onError, onDropboxError }: { onBrowseDropbox: () => void; onError: (message: string) => void; onDropboxError: (message: string) => void }) {
  const { library, snapshot: { preferences, status } } = usePersonalLibrary();
  const input = useRef<HTMLInputElement>(null);
  const chosenSource = useRef<FolderChoice | undefined>(undefined);
  const pendingDecision = useRef<FolderDecision | undefined>(undefined);
  const visibleLibrary = useRef<typeof library | undefined>(undefined);
  const [decision, setDecision] = useState<FolderDecision>();
  const [busy, setBusy] = useState(false);
  const keepFolder = canKeepFolder();

  useLayoutEffect(() => {
    visibleLibrary.current = library;
    return () => {
      visibleLibrary.current = undefined;
      pendingDecision.current?.resolve(false);
      pendingDecision.current = undefined;
      chosenSource.current = undefined;
    };
  }, [library]);

  function finishDecision(decision: FolderDecision, accepted: boolean) {
    if (pendingDecision.current !== decision) return;
    pendingDecision.current = undefined;
    setDecision(undefined);
    decision.resolve(accepted);
  }

  const validDecision = decision && preferences.sources.some(source =>
    source.id === decision.source.id && source.name === decision.source.name &&
    source.kind === decision.source.kind && source.address === decision.source.address);
  useLayoutEffect(() => {
    if (decision && pendingDecision.current !== decision) setDecision(undefined);
    else if (decision && !validDecision) finishDecision(decision, false);
  }, [decision, validDecision]);

  function confirmChoice(choice: FolderChoice) {
    return async () => {
      if (visibleLibrary.current !== library || !choice.anchor.isConnected || pendingDecision.current) return false;
      return new Promise<boolean>(resolve => {
        const decision = { ...choice, resolve };
        pendingDecision.current = decision;
        setDecision(decision);
      });
    };
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    onError("");
    try {
      await action();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) {
        onError(cause instanceof Error ? cause.message : "Couldn’t open this folder.");
      }
    } finally {
      setBusy(false);
    }
  }

  function choose(choice?: FolderChoice) {
    onError("");
    const source = choice?.source;
    const kind = source?.kind === "dropbox" ? "dropbox" : "local";
    // The picker must be called in the opening click's activation; approval
    // happens only after a folder has been selected, before indexing starts.
    if (keepFolder) void run(() => library.pickFolder(kind, source, choice && confirmChoice(choice)));
    else {
      chosenSource.current = choice;
      input.current?.click();
    }
  }

  return (
    <div className="location-connections">
      <DropboxLocation onBrowse={onBrowseDropbox} onError={onDropboxError} />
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
                      onClick={event => chooseAgain ? choose({ source, anchor: event.currentTarget }) : void run(() => library.refresh(source))}
                      aria-haspopup={chooseAgain ? "dialog" : undefined}
                      aria-expanded={chooseAgain ? Boolean(validDecision && decision?.source.id === source.id) : undefined}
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
          const files = Array.from(event.currentTarget.files ?? []);
          const choice = chosenSource.current;
          const source = choice?.source;
          chosenSource.current = undefined;
          event.currentTarget.value = "";
          if (files.length) void run(() => library.useFiles(source?.kind === "dropbox" ? "dropbox" : "local", files, source, choice && confirmChoice(choice)));
        }} />
      </PanelSection>
      {decision && validDecision && pendingDecision.current === decision && <PanelConfirmation
        anchor={decision.anchor} title={`Reconnect “${decision.source.name}”?`}
        message="Your browser can’t verify that you selected the original folder. Continue only if it’s the same folder."
        acceptLabel="Reconnect" tone="accent" onAccept={() => finishDecision(decision, true)}
        onCancel={() => finishDecision(decision, false)} />}
    </div>
  );
}
