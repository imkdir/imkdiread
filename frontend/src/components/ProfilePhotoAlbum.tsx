import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import {
  deleteWallpaper,
  getUploadedPreviewFile,
  removeBuiltinWallpaper,
  selectHomeWallpaper,
  uploadWallpaper,
  usePersonalWallpapers,
} from "../hooks/usePersonalWallpapers";
import { itemKey, type LibraryItem } from "../services/personalLibrary";
import { PanelBody, PanelButton, PanelHeader, PanelImageUpload, PanelNavButton, PanelSurface } from "../ui/panel";
import { AppIcon } from "./AppIcon";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./ProfilePhotoAlbum.css";

type Photo = {
  title: string;
  key: string;
  item?: LibraryItem;
  url?: string;
  file?: File;
  deletable?: boolean;
  kind?: "wallpaper" | "builtin";
  filename?: string;
};

const tileTransition = { duration: 0.22, ease: [0.22, 1, 0.36, 1] } as const;

function PhotoImage({ photo, lazy }: { photo: Photo; lazy?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(!lazy);
  const [failed, setFailed] = useState(false);
  const item = usePersonalMedia(visible ? photo.item : undefined);
  const saved = usePersonalImage(visible ? (photo.file ?? photo.url) : undefined);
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

export function ProfilePhotoAlbum({ accountId, active, onBack }: {
  accountId: string;
  active: boolean;
  onBack: () => void;
}) {
  const { snapshot } = usePersonalLibrary();
  const isHome = useLocation().pathname === "/";
  const reduceMotion = useReducedMotion();
  const { images: wallpapers, builtinImages } = usePersonalWallpapers(active ? accountId : undefined);
  const [selected, setSelected] = useState<Photo>();
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [limit, setLimit] = useState(24);
  const [uploading, setUploading] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  const photos: Photo[] = [
    ...wallpapers.map((url, index) => ({
      title: "Wallpaper " + (index + 1),
      key: url,
      url,
      file: getUploadedPreviewFile(url),
      deletable: true,
      kind: "wallpaper" as const,
    })),
    ...snapshot.items.filter(({ media }) => media === "image")
      .map((item) => ({ title: item.title, key: itemKey(item.sourceId, item.path), item })),
    ...builtinImages.map(({ filename, url }) => ({
      title: filename.replace(/\.[^.]+$/, "") || "Photo",
      key: "builtin:" + filename,
      url,
      deletable: true,
      kind: "builtin" as const,
      filename,
    })),
  ];

  async function upload(file: File) {
    setUploading(true);
    setError("");
    try {
      await uploadWallpaper(file);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t upload this wallpaper.");
    } finally {
      setUploading(false);
    }
  }

  async function remove(photo: Photo) {
    if (deletingKey) return;
    setDeletingKey(photo.key);
    setError("");
    try {
      if (photo.kind === "builtin" && photo.filename) {
        await removeBuiltinWallpaper(photo.filename);
      } else if (photo.url) {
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
      setDeletingKey(null);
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
          <AnimatePresence mode="popLayout" initial={false}>
            {photos.slice(0, limit).map((photo) => {
              const armed = armedKey === photo.key;
              const deleting = deletingKey === photo.key;
              return (
                <motion.li
                  key={photo.key}
                  layout={!reduceMotion}
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.84 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.78 }}
                  transition={tileTransition}
                >
                  <button
                    type="button"
                    className="profile-photo-album__tile"
                    aria-label={isHome ? "Use " + photo.title + " as home wallpaper" : photo.title}
                    onClick={() => {
                      setArmedKey(null);
                      if (isHome) {
                        selectHomeWallpaper(photo.key);
                        return;
                      }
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
                      disabled={deleting}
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
                </motion.li>
              );
            })}
            <motion.li
              key="__upload__"
              layout={reduceMotion ? false : "position"}
              transition={tileTransition}
            >
              <PanelImageUpload
                shape="square"
                className="profile-photo-album__upload"
                placeholderIcon="photo"
                placeholderSize={28}
                aria-label="Upload home wallpaper"
                title="Upload home wallpaper"
                disabled={uploading}
                onSelect={(file) => void upload(file)}
              />
            </motion.li>
          </AnimatePresence>
        </ul>
        {photos.length > limit && (
          <PanelButton variant="borderless" className="profile-photo-album__more" onClick={() => setLimit((value) => value + 24)}>
            Show more
          </PanelButton>
        )}
        {uploading && <p className="profile-photo-album__status" role="status">Uploading…</p>}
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
