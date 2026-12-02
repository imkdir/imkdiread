import { useEffect, useRef, useState } from "react";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { uploadWallpaper, usePersonalWallpapers } from "../hooks/usePersonalWallpapers";
import { itemKey, type LibraryItem } from "../services/personalLibrary";
import { AppIcon } from "./AppIcon";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./ProfilePhotoAlbum.css";

type Photo = { title: string; key: string; item?: LibraryItem; url?: string };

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
        <AppIcon name="instagram" size={24} />}
    </span>
  );
}

export function ProfilePhotoAlbum({ accountId, active, onBack }: { accountId: string; active: boolean; onBack: () => void }) {
  const { snapshot } = usePersonalLibrary();
  const wallpapers = usePersonalWallpapers(active ? accountId : undefined);
  const [selected, setSelected] = useState<Photo>();
  const [limit, setLimit] = useState(24);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const photos: Photo[] = [
    ...wallpapers.map((url, index) => ({ title: "Wallpaper " + (index + 1), key: url, url })),
    ...snapshot.items.filter(({ media }) => media === "image")
      .map((item) => ({ title: item.title, key: itemKey(item.sourceId, item.path), item })),
  ];

  async function upload(file: File) {
    setBusy(true);
    setError("");
    try { await uploadWallpaper(file); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t upload this wallpaper."); }
    finally { setBusy(false); }
  }

  return (
    <section className="reader-panel-surface profile-drawer profile-photo-album">
      <header className="profile-drawer__header">
        <button type="button" onClick={onBack} aria-label="Back to Profile"><AppIcon name="chevron-backward" size={18} /></button>
        <h2>Photo Album</h2>
      </header>
      <ul className="profile-photo-album__grid" aria-label="Photos">
        {photos.slice(0, limit).map((photo) => (
          <li key={photo.key}>
            <button type="button" aria-label={photo.title} onClick={() => {
              setSelected(photo);
              dialog.current?.showModal();
            }}><PhotoImage photo={photo} lazy /></button>
          </li>
        ))}
        <li>
          <label className="profile-photo-album__upload" title="Upload home wallpaper">
            <AppIcon name="instagram" size={28} />
            <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload home wallpaper"
              disabled={busy} onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void upload(file);
              }} />
          </label>
        </li>
      </ul>
      {photos.length > limit && <button type="button" onClick={() => setLimit((value) => value + 24)}>Show more</button>}
      {busy && <p role="status">Uploading…</p>}
      {error && <p role="alert">{error}</p>}
      <dialog className="profile-photo-album__viewer" ref={dialog} onClose={() => setSelected(undefined)}
        onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
        {selected && <>
          <header><h3>{selected.title}</h3><button type="button" onClick={() => dialog.current?.close()}>Close</button></header>
          <PhotoImage photo={selected} key={selected.key} />
        </>}
      </dialog>
    </section>
  );
}
