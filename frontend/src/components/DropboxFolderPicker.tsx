import { useCallback, useEffect, useMemo, useState } from "react";
import { personalAPI } from "../services/personalCatalogue";
import {
  SkeletonBlock, SkeletonLine, SkeletonStatus,
  PanelBody,
  PanelButton,
  PanelGroupedTable,
  PanelHeader,
  PanelNavButton,
  PanelPlaceholderCell,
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
  const { library } = usePersonalLibrary();
  const [listing, setListing] = useState<FolderPage>({ folders: [], cursor: null });
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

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
    if (selected === undefined || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      await personalAPI("/api/dropbox/folder", {
        method: "PUT", body: JSON.stringify({ path: selected }), timeoutMs: 35_000,
      });
      void library.loadDropbox();
      onBack();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "Couldn’t choose this folder.");
      setSaving(false);
    }
  }

  function renderFolder({ name, path }: DropboxFolder) {
    const key = path.toLowerCase();
    const children = childrenByParent.get(key);
    const isExpanded = !collapsed.has(key);
    const isSelected = selected === path;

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
              disabled={saving}
              onClick={() => toggle(key)}
            />
          )}
          <PanelTableCell
            icon="folder"
            title={name}
            aria-pressed={isSelected}
            disabled={saving}
            onClick={() => {
              setSelected(path);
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
        leading={<PanelNavButton aria-label="Back to Folders" title="Back to Folders" disabled={saving} onClick={onBack} />}
        trailing={<PanelButton variant="bordered" disabled={selected === undefined || saving} onClick={() => void choose()}>Choose</PanelButton>}
      />
      <PanelBody>
        {(folders.length > 0 || loading) && (
          <PanelGroupedTable className="location-folder-picker__tree">
            <ul className="location-folder-tree" aria-label="Dropbox folders" aria-busy={loading}>
              {folders.map(renderFolder)}
              {loading && Array.from({ length: 5 }, (_, i) => <li key={`pending-${i}`} aria-hidden="true"><div className="location-folder-tree__row">
                <span className="location-folder-tree__disclosure-placeholder" />
                <PanelTableCell icon={<SkeletonBlock width={18} height={18} />} title={<SkeletonLine width={["65%", "48%", "78%"][i % 3]} />} />
              </div></li>)}
            </ul>
          </PanelGroupedTable>
        )}
        {loading && <SkeletonStatus label="Loading folders" />}
        {loadError && <PanelPlaceholderCell role="alert" tone="danger">{loadError}</PanelPlaceholderCell>}
        {!loading && (loadError || listing.cursor) && (
          <PanelButton className="location-folder-picker__more" variant="bordered" size="sm" disabled={saving}
            onClick={() => void load(listing.cursor)}>
            {loadError ? "Try again" : "Load more"}
          </PanelButton>
        )}
        {!loading && !loadError && !listing.cursor && folders.length === 0 && (
          <p className="plato-page-empty" role="status">No Dropbox folders found.</p>
        )}
        {saveError && <p className="location-connections__error" role="alert">{saveError}</p>}
      </PanelBody>
    </PanelSurface>
  );
}
