import { useEffect, useRef, useState } from "react";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { deleteWallpaper, uploadWallpaper, usePersonalWallpapers } from "../hooks/usePersonalWallpapers";
import { personalAPI } from "../services/personalCatalogue";
import { itemKey, type LibraryItem } from "../services/personalLibrary";
import { request } from "../utils/APIClient";
import { readJsonSafe } from "../utils/apiResponse";
import { PanelBody, PanelButton, PanelHeader, PanelImageUpload, PanelNavButton, PanelSurface } from "../ui/panel";
import { AppIcon } from "./AppIcon";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./ProfilePhotoAlbum.css";

type Photo = {
  title: string;
  key: string;
  item?: LibraryItem;
  url?: string;
  deletable?: boolean;
  kind?: "wallpaper" | "screensaver";
  filename?: string;
};

function PhotoImage({ photo, lazy }: { photo: Photo; lazy?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(!lazy);
  const [failed, setFailed] = useState(false);
  const item = usePersonalMedia(visible ? photo.item : undefined);
  const saved = usePersonalImage(visible ? photo.url : undefined);
  const url = item?.url ?? saved;
  useEffect(() => {
    if (!lazy || visible || !ref.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setVisible(true);
      observer.disconnect();
    }, { rootMargin: "100px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [lazy, visible]);
  return (
    <span ref={ref} className="profile-photo-album__image">
      {url && !failed ? <img src={url} alt={lazy ? "" : photo.title} onError={() => setFailed(true)} /> :
        <AppIcon name="photo" size={24} />}
    </span>
  );
}

export function ProfilePhotoAlbum({ accountId, isAdmin = false, active, onBack }: {
  accountId: string;
  isAdmin?: boolean;
  active: boolean;
  onBack: () => void;
}) {
  const { snapshot } = usePersonalLibrary();
  const wallpapers = usePersonalWallpapers(active ? accountId : undefined);
  const [screensavers, setScreensavers] = useState<string[]>([]);
  const [selected, setSelected] = useState<Photo>();
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [limit, setLimit] = useState(24);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void request("/api/screensavers", { signal: controller.signal })
      .then((response) => readJsonSafe<{ images?: string[] }>(response))
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data?.images)) {
          setScreensavers(data.images);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [active]);

  const photos: Photo[] = [
    ...wallpapers.map((url, index) => ({
      title: "Wallpaper " + (index + 1),
      key: url,
      url,
      deletable: true,
      kind: "wallpaper" as const,
    })),
    ...snapshot.items.filter(({ media }) => media === "image")
      .map((item) => ({ title: item.title, key: itemKey(item.sourceId, item.path), item })),
    ...screensavers.map((url) => {
      const rawFilename = url.split("/").pop()?.split("?")[0] || "";
      let filename = rawFilename;
      try { filename = decodeURIComponent(rawFilename); } catch { /* Keep raw filename. */ }
      return {
        title: filename.replace(/\.[^.]+$/, "") || "Screensaver",
        key: "screensaver:" + url,
        url,
        deletable: isAdmin && Boolean(filename),
        kind: "screensaver" as const,
        filename,
      };
    }),
  ];

  async function upload(file: File) {
    setBusy(true);
    setError("");
    try { await uploadWallpaper(file); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t upload this wallpaper."); }
    finally { setBusy(false); }
  }

  async function remove(photo: Photo) {
    if (!photo.url || busy) return;
    setBusy(true);
    setError("");
    try {
      if (photo.kind === "screensaver" && photo.filename) {
        await personalAPI<{ success: boolean }>("/api/screensavers/" + encodeURIComponent(photo.filename), {
          method: "DELETE",
        });
        setScreensavers((current) => current.filter((url) => url !== photo.url));
      } else {
        await deleteWallpaper(photo.url);
      }
      setArmedKey(null);
      if (selected?.key === photo.key) {
        dialog.current?.close();
        setSelected(undefined);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t delete this photo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PanelSurface className="profile-photo-album">
      <PanelHeader
        leading={
          <PanelNavButton direction="back" aria-label="Back to Profile" title="Back to Profile" onClick={onBack} />
        }
        title="Photo Album"
      />
      <PanelBody gap="md">
        <ul className="profile-photo-album__grid" aria-label="Photos">
          {photos.slice(0, limit).map((photo) => {
            const armed = armedKey === photo.key;
            return (
              <li key={photo.key}>
                <button
                  type="button"
                  className="profile-photo-album__tile"
                  aria-label={photo.title}
                  onClick={() => {
                    setArmedKey(null);
                    setSelected(photo);
                    dialog.current?.showModal();
                  }}
                >
                  <PhotoImage photo={photo} lazy />
                </button>
                {photo.deletable && (
                  <PanelButton
                    variant="icon"
                    bordered
                    size="sm"
                    icon="trash"
                    tone={armed ? "danger" : "default"}
                    className={["profile-photo-album__delete", armed && "is-armed"].filter(Boolean).join(" ")}
                    aria-label={armed ? "Confirm delete " + photo.title : "Delete " + photo.title}
                    title={armed ? "Click again to delete" : "Delete"}
                    disabled={busy}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!armed) {
                        setArmedKey(photo.key);
                        return;
                      }
                      void remove(photo);
                    }}
                    onBlur={() => {
                      if (armed) setArmedKey(null);
                    }}
                  />
                )}
              </li>
            );
          })}
          <li>
            <PanelImageUpload
              shape="square"
              className="profile-photo-album__upload"
              placeholderIcon="photo"
              placeholderSize={28}
              aria-label="Upload home wallpaper"
              title="Upload home wallpaper"
              disabled={busy}
              onSelect={(file) => void upload(file)}
            />
          </li>
        </ul>
        {photos.length > limit && (
          <PanelButton variant="borderless" className="profile-photo-album__more" onClick={() => setLimit((value) => value + 24)}>
            Show more
          </PanelButton>
        )}
        {busy && <p className="profile-photo-album__status" role="status">Working…</p>}
        {error && <p className="profile-photo-album__error" role="alert">{error}</p>}
      </PanelBody>
      <dialog className="profile-photo-album__viewer" ref={dialog} onClose={() => setSelected(undefined)}
        onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
        {selected && <>
          <header>
            <h3>{selected.title}</h3>
            <PanelButton variant="borderless" size="sm" onClick={() => dialog.current?.close()}>Close</PanelButton>
          </header>
          <PhotoImage photo={selected} key={selected.key} />
        </>}
      </dialog>
    </PanelSurface>
  );
}
