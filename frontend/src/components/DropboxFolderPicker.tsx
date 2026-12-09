import { useCallback, useEffect, useMemo, useState } from "react";
import { dropboxLocations } from "../services/personalLibrary";
import { personalAPI } from "../services/personalCatalogue";
import {
  SkeletonBlock, SkeletonLine, SkeletonStatus,
  PanelBody,
  PanelButton,
  PanelGroupedTable,
  PanelFooter,
  PanelHeader,
  PanelNavButton,
  usePanelSubmission,
  PanelIssue,
  PanelSelectionMark,
  PanelSurface,
  PanelTableCell,
} from "../ui/panel";
import { usePersonalLibrary } from "./PersonalLibraryContext";

interface DropboxFolder {
  name: string;
  path: string;
}

interface FolderPage {
  folders: DropboxFolder[];
  cursor: string | null;
}

export function DropboxFolderPicker({ onBack }: { onBack: () => void }) {
  const { library, snapshot } = usePersonalLibrary();
  const [listing, setListing] = useState<FolderPage>({ folders: [], cursor: null });
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [expectedSourceIds] = useState(() => dropboxLocations(snapshot.dropbox).map(source => source.id));
  const [selected, setSelected] = useState<string[]>(() => dropboxLocations(snapshot.dropbox).map(source => source.address === "/" ? "" : source.address ?? ""));
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const { saving: submitting, beginSaving, endSaving } = usePanelSubmission();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [disconnecting, setDisconnecting] = useState(false);

  const childrenByParent = useMemo(() => {
    const uniqueFolders = new Map(listing.folders.map((folder) => [folder.path.toLowerCase(), folder]));
    const children = new Map<string, DropboxFolder[]>();
    for (const [path, folder] of uniqueFolders) {
      const parent = path.slice(0, path.lastIndexOf("/"));
      const siblings = children.get(parent) ?? [];
      siblings.push(folder);
      children.set(parent, siblings);
    }
    for (const siblings of children.values()) {
      siblings.sort((a, b) => a.name.localeCompare(b.name));
    }
    return children;
  }, [listing.folders]);

  const load = useCallback(async (cursor: string | null, signal?: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    const params = new URLSearchParams({ recursive: "1" });
    if (cursor) params.set("cursor", cursor);
    try {
      const page = await personalAPI<FolderPage>("/api/dropbox/folders?" + params, { signal, timeoutMs: 35_000 });
      if (!signal?.aborted) {
        setListing((current) => ({ folders: cursor ? [...current.folders, ...page.folders] : page.folders, cursor: page.cursor }));
      }
    } catch (cause) {
      if (!signal?.aborted) {
        setLoadError(cause instanceof Error ? cause.message : "Couldn’t load Dropbox folders.");
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(null, controller.signal);
    return () => controller.abort();
  }, [load]);

  function toggle(path: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  async function choose() {
    if (loading || submitting || !beginSaving()) return;
    setSaving(true);
    setSaveError("");
    try {
      await personalAPI("/api/dropbox/folder", {
        method: "PUT", body: JSON.stringify({ paths: selected, expectedSourceIds }), timeoutMs: 125_000,
      });
      void library.loadDropbox();
      onBack();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "Couldn’t choose these folders.");
    } finally {
      setSaving(false);
      endSaving();
    }
  }

  async function disconnect() {
    if (submitting || !beginSaving()) return;
    setDisconnecting(true);
    setSaveError("");
    try {
      await personalAPI("/api/dropbox", { method: "DELETE", timeoutMs: 45_000 });
      await library.loadDropbox();
      onBack();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "Couldn’t disconnect Dropbox.");
    } finally {
      setDisconnecting(false);
      endSaving();
    }
  }

  function renderFolder({ name, path }: DropboxFolder) {
    const key = path.toLowerCase();
    const children = childrenByParent.get(key);
    const isExpanded = !collapsed.has(key);
    const isSelected = selected.some(value => value.toLowerCase() === key);

    return (
      <li key={key}>
        <div className="location-folder-tree__row">
          {!children ? (
            <span className="location-folder-tree__disclosure-placeholder" />
          ) : (
            <PanelButton
              variant="icon"
              size="sm"
              icon="chevron-backward"
              className="location-folder-tree__disclosure"
              aria-label={(isExpanded ? "Collapse " : "Expand ") + name}
              aria-expanded={isExpanded}
              disabled={saving || disconnecting}
              onClick={() => toggle(key)}
            />
          )}
          <PanelTableCell
            icon="folder"
            title={name}
            aria-pressed={isSelected}
            disabled={saving || disconnecting}
            onClick={() => {
              if (isSelected) { setSelected(current => current.filter(value => value.toLowerCase() !== key)); setSaveError(""); return; }
              if (selected.length >= 20) { setSaveError("Choose up to 20 folders."); return; }
              if (selected.some(value => key.startsWith(value.toLowerCase() + "/") || value.toLowerCase().startsWith(key + "/"))) {
                setSaveError("Choose non-overlapping folders. A folder already includes its subfolders."); return;
              }
              setSelected(current => [...current, path]);
              setSaveError("");
            }}
            actions={isSelected ? <PanelSelectionMark /> : undefined}
          />
        </div>
        {isExpanded && children && <ul className="location-folder-tree">{children.map(renderFolder)}</ul>}
      </li>
    );
  }

  const folders = childrenByParent.get("") ?? [];

  return (
    <PanelSurface>
      <PanelHeader
        title="Dropbox"
        leading={<PanelNavButton aria-label="Back to Folders" title="Back" disabled={saving || disconnecting} onClick={onBack} />}
        trailing={<PanelNavButton direction="save" loading={saving} title="Choose" aria-label="Choose Dropbox folders" disabled={saving || disconnecting || loading} onClick={() => void choose()} />}
      />
      <PanelBody>
        {(folders.length > 0 || loading) && (
          <PanelGroupedTable className="location-folder-picker__tree">
            <ul className="location-folder-tree" aria-label="Dropbox folders" aria-busy={loading}>
              {selected.includes("") && <li><PanelTableCell icon="folder" title="Dropbox root" aria-pressed={true} actions={<PanelSelectionMark />} disabled={saving || disconnecting} onClick={() => setSelected(current => current.filter(path => path !== ""))} /></li>}
              {folders.map(renderFolder)}
              {loading && !folders.length && !listing.cursor && Array.from({ length: 5 }, (_, i) => <li key={`pending-${i}`} aria-hidden="true"><div className="location-folder-tree__row">
                <span className="location-folder-tree__disclosure-placeholder" />
                <PanelTableCell icon={<SkeletonBlock width={18} height={18} />} title={<SkeletonLine width={["65%", "48%", "78%"][i % 3]} />} />
              </div></li>)}
            </ul>
          </PanelGroupedTable>
        )}
        {loading && <SkeletonStatus label="Loading folders" />}
        {listing.cursor && (
          <PanelButton className="location-folder-picker__more" variant="icon" bordered size="sm" icon={loadError ? "retry" : "expand"}
            title={loadError ? "Retry" : "More"} aria-label={loadError ? "Retry loading folders" : "Load more folders"}
            loading={loading} disabled={saving || disconnecting} onClick={() => void load(listing.cursor)} />
        )}
        {!loading && !loadError && !listing.cursor && folders.length === 0 && (
          <p className="plato-page-empty" role="status">No Dropbox folders found.</p>
        )}
      </PanelBody>
      {(saveError || loadError) && <PanelIssue key={saveError || loadError} message={saveError || loadError}
        onDismiss={saveError ? () => setSaveError("") : undefined} dismissible={Boolean(saveError)}
        action={!saveError && <button type="button" disabled={saving || disconnecting || loading} onClick={() => void load(listing.cursor)}>Retry</button>} />}
      <PanelFooter trailing={<PanelButton variant="icon" bordered icon="disconnect" tone="danger" title="Disconnect" aria-label="Disconnect Dropbox authorization" disabled={saving || disconnecting} loading={disconnecting} onClick={() => void disconnect()} />} />
    </PanelSurface>
  );
}
