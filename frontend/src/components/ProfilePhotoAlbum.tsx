import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { useImageVisibility } from "../hooks/useImageVisibility";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import {
  deleteWallpaper,
  getUploadedPreview,
  removeBuiltinWallpaper,
  uploadWallpaper,
  usePersonalWallpapers,
} from "../hooks/usePersonalWallpapers";
import { isReaderResumePath, requestReaderResume, type WallpaperHomeState } from "../services/readerResume";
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
  preview?: Blob;
  deletable?: boolean;
  kind?: "wallpaper" | "builtin";
  filename?: string;
};

const tileTransition = { duration: 0.22, ease: [0.22, 1, 0.36, 1] } as const;

function PhotoImage({ photo }: { photo: Photo }) {
  const ref = useRef<HTMLSpanElement>(null);
  const visible = useImageVisibility(ref);
  const [failedUrl, setFailedUrl] = useState<string>();
  const item = usePersonalMedia(visible ? photo.item : undefined, "thumbnail");
  const saved = usePersonalImage(visible ? (photo.preview ?? photo.url) : undefined, "thumbnail");
  const url = item?.url ?? saved;
  return (
    <span ref={ref} className="profile-photo-album__image">
      {url && failedUrl !== url ? <img src={url} alt="" decoding="async" onError={() => setFailedUrl(url)} /> :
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
  const location = useLocation();
  const navigate = useNavigate();
  const isHome = location.pathname === "/";
  const reduceMotion = useReducedMotion();
  const { images: wallpapers, builtinImages } = usePersonalWallpapers(active ? accountId : undefined);
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [limit, setLimit] = useState(24);
  const [uploading, setUploading] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [error, setError] = useState("");

  const photos: Photo[] = [
    ...wallpapers.map((url, index) => ({
      title: `Photo ${index + 1}`,
      key: url,
      url: url + "?size=thumbnail",
      preview: getUploadedPreview(url, accountId, true),
      deletable: true,
      kind: "wallpaper" as const,
    })),
    ...snapshot.items.filter(({ media }) => media === "image")
      .map((item) => ({ title: item.title, key: itemKey(item.sourceId, item.path), item })),
    ...builtinImages.map(({ filename, url }) => ({
      title: filename.replace(/\.[^.]+$/, "") || "Photo",
      key: "builtin:" + filename,
      url: url + "?size=thumbnail",
      deletable: true,
      kind: "builtin" as const,
      filename,
    })),
  ];

  async function upload(file: File) {
    setUploading(true);
    setError("");
    try {
      await uploadWallpaper(file, accountId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t upload photo.");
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
      } else if (photo.kind === "wallpaper") {
        await deleteWallpaper(photo.key);
      }
      setArmedKey(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t delete photo.");
    } finally {
      setDeletingKey(null);
    }
  }

  function showWallpaper(photo: Photo) {
    setArmedKey(null);
    const previous = location.state as Partial<WallpaperHomeState> | null;
    const wallpaperResume = isHome
      ? previous?.wallpaperAccountId === accountId && isReaderResumePath(previous.wallpaperResume) ? previous.wallpaperResume : undefined
      : requestReaderResume(location.pathname + location.search);
    const state: WallpaperHomeState = { wallpaperKey: photo.key, wallpaperAccountId: accountId, wallpaperResume };
    navigate("/", { replace: isHome, state });
  }

  return (
    <PanelSurface className="profile-photo-album">
      <PanelHeader
        leading={
          <PanelNavButton direction="back" aria-label="Back to Profile" title="Back" onClick={onBack} />
        }
        title="Photos"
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
                  layout={!reduceMotion && (uploading || deletingKey !== null)}
                  initial={reduceMotion || !uploading ? false : { opacity: 0, scale: 0.84 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.78 }}
                  transition={tileTransition}
                  onPointerLeave={(event) => {
                    if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
                    if (!event.currentTarget.querySelector(":focus-visible")) {
                      setArmedKey(current => current === photo.key ? null : current);
                    }
                  }}
                >
                  <button
                    type="button"
                    className="profile-photo-album__tile"
                    aria-label={`Use ${photo.title} as wallpaper`}
                    onClick={() => showWallpaper(photo)}
                  >
                    <PhotoImage photo={photo} />
                  </button>
                  {photo.deletable && (
                    <PanelButton
                      variant="icon"
                      bordered
                      size="sm"
                      icon={armed ? "trash-confirm" : "trash"}
                      tone={armed ? "danger" : "default"}
                      className={["profile-photo-album__delete", armed && "is-armed"].filter(Boolean).join(" ")}
                      aria-label={armed ? `Confirm ${photo.title}` : `Delete ${photo.title}`}
                      title={armed ? "Confirm" : "Delete"}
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
              layout={!reduceMotion && (uploading || deletingKey !== null) ? "position" : false}
              transition={tileTransition}
            >
              <PanelImageUpload
                shape="square"
                className="profile-photo-album__upload"
                placeholderIcon="photo"
                placeholderSize={28}
                aria-label="Upload photo"
                title="Upload"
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
    </PanelSurface>
  );
}
