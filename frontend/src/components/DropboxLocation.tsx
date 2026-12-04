import { useState } from "react";
import { personalAPI } from "../services/personalCatalogue";
import {
  SkeletonBlock, SkeletonLine, SkeletonStatus,
  PanelGroupedTable,
  PanelPlaceholderCell,
  PanelSection,
  PanelSectionAction,
  PanelSectionHeader,
  PanelTableCell,
  PanelTableCellAction,
} from "../ui/panel";
import { DropboxFileIcon } from "./FinderButton";
import { usePersonalLibrary } from "./PersonalLibraryContext";

export function DropboxLocation({ onBrowse }: { onBrowse: () => void }) {
  const { library, snapshot } = usePersonalLibrary();
  const dropbox = snapshot.dropbox;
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

  function removeFolder() {
    void run(async () => {
      await personalAPI("/api/dropbox/folder", { method: "DELETE" });
      await library.loadDropbox();
    });
  }

  const source = dropbox?.source;
  const status = source && snapshot.status[source.id];
  const activeError = error || snapshot.dropboxError;

  return (
    <PanelSection aria-label="Dropbox">
      <PanelSectionHeader
        title={<><DropboxFileIcon size="calc(28px - 4pt)" /><span>Dropbox</span></>}
        action={
          <PanelSectionAction
            variant="borderless"
            aria-label={dropbox?.connected ? (source ? "Change Dropbox folder" : "Add Dropbox folder") : "Connect Dropbox"}
            disabled={busy || !dropbox?.configured}
            onClick={dropbox?.connected ? onBrowse : authorize}
          >
            {dropbox?.connected ? (source ? "Change" : "Add") : "Connect"}
          </PanelSectionAction>
        }
      />
      {!dropbox && !activeError && <SkeletonStatus label="Checking Dropbox" />}
      <PanelGroupedTable>
        {source ? (
          <PanelTableCell
            layout="stack"
            icon="folder"
            iconSize={19}
            title={source.name}
            subtitle={status?.error ?? (status?.state === "scanning" ? <><SkeletonStatus label="Scanning Dropbox" /><SkeletonLine width="9ch" /></> : status?.state === "ready" && status.itemCount === 0 ? "No PDFs or images found." : undefined)}
            subtitleTone={status?.error ? "danger" : undefined}
            actions={
              <>
                <PanelTableCellAction
                  icon="retry"
                  disabled={busy || status?.state === "scanning"}
                  aria-label={"Refresh " + source.name}
                  title="Refresh"
                  onClick={() => void run(() => library.loadDropbox())}
                />
                <PanelTableCellAction
                  icon="minus-circle"
                  tone="danger"
                  disabled={busy}
                  aria-label={"Remove " + source.name}
                  title="Remove"
                  onClick={removeFolder}
                />
              </>
            }
          />
        ) : dropbox && !dropbox.configured ? (
          <PanelPlaceholderCell icon="info-circle">Dropbox isn’t available.</PanelPlaceholderCell>
        ) : !dropbox && !activeError ? (
          <PanelTableCell layout="stack" icon={<SkeletonBlock width={19} height={19} />} title={<SkeletonLine width="70%" />} subtitle={<SkeletonLine width="45%" />} />
        ) : dropbox ? (
          <PanelPlaceholderCell>{dropbox.connected ? "No folder selected." : "Connect Dropbox."}</PanelPlaceholderCell>
        ) : null}
      </PanelGroupedTable>
      {activeError && <p className="location-connections__error" role="alert">{activeError}</p>}
    </PanelSection>
  );
}
