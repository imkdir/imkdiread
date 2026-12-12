import { PersonalImageUpload } from "./PersonalImageUpload";
import { useAuth } from "./AuthContext";
import { isCurrentAccountScope } from "../application/accountScope";
import { itemKey } from "../domain/fileAssociations";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useArtworkFailure, useImageVisibility } from "../ui/artwork";
import { admitAfterPanelMotion } from "../ui/panel";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import {
  deleteWallpaper,
  getUploadedPreview,
  removeBuiltinWallpaper,
  uploadWallpaper,
} from "../services/wallpapers";
import { usePersonalWallpapers } from "../hooks/usePersonalWallpapers";
import { type LibraryItem } from "../services/personalLibrary";
import { PanelBody, PanelButton, PanelHeader, PanelIssue, PanelNavButton, PanelSurface } from "../ui/panel";
import { AppIcon } from "../ui/icon";
import { usePersonalLibraryInstance } from "./PersonalLibraryContext";
import { publicImageUrl } from "../utils/publicImageUrl";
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

const PhotoImage = memo(function PhotoImage({ photo }: { photo: Photo }) {
  const ref = useRef<HTMLSpanElement>(null);
  const visible = useImageVisibility(ref, true, true);
  const item = usePersonalMedia(visible ? photo.item : undefined, "thumbnail");
  const saved = usePersonalImage(visible ? (photo.preview ?? photo.url) : undefined, "thumbnail");
  const url = item?.url ?? saved;
  const { failed, onError } = useArtworkFailure(url);
  const [publishedUrl, setPublishedUrl] = useState<string>();
  // Admission delays starting work; a request already in flight can still
  // finish during a later slide. Do not attach a new image to the moving
  // gallery until the same panel gate permits publication.
  useEffect(() => {
    if (!url || !ref.current) return;
    return admitAfterPanelMotion(ref.current, () => setPublishedUrl(url));
  }, [url]);
  return (
    <span ref={ref} className="profile-photo-album__image">
      {url && publishedUrl === url && !failed ? <img src={url} alt="" decoding="async" onError={onError} /> :
        <AppIcon name="photo" size={24} />}
    </span>
  );
}, (previous, next) => previous.photo.item === next.photo.item && previous.photo.url === next.photo.url && previous.photo.preview === next.photo.preview);

export const ProfilePhotoAlbum = memo(function ProfilePhotoAlbum({ accountId, onBack, onSelectWallpaper }: {
  accountId: string;
  onBack: () => void;
  onSelectWallpaper: (key: string) => void;
}) {
  const { scope } = useAuth();
  const library = usePersonalLibraryInstance();
  const getImages = useMemo(() => {
    let inventory: LibraryItem[] | undefined;
    let images: LibraryItem[] = [];
    return () => {
      const items = library.getSnapshot().items;
      if (items !== inventory) {
        inventory = items;
        const next = items.filter(item => item.media === "image");
        if (next.length !== images.length || next.some((item, index) => item !== images[index])) images = next;
      }
      return images;
    };
  }, [library]);
  const locationImages = useSyncExternalStore(library.subscribe, getImages);
  const reduceMotion = useReducedMotion();
  // The mounted album owns its catalogue. Closing the panel only changes its
  // presentation; clearing the catalogue here would animate tile exits and
  // revoke their image URLs during the shared rail transition.
  const { images: wallpapers, builtinImages } = usePersonalWallpapers(accountId);
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [limit, setLimit] = useState(24);
  const [uploading, setUploading] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [error, setError] = useState("");

  const photos = useMemo<Photo[]>(() => [
    ...wallpapers.map((url, index) => ({
      title: `Photo ${index + 1}`,
      key: url,
      url: url + "?size=thumbnail",
      preview: getUploadedPreview(url, accountId, true),
      deletable: true,
      kind: "wallpaper" as const,
    })),
    ...locationImages
      .map((item) => ({ title: item.title, key: itemKey(item.sourceId, item.path), item })),
    ...builtinImages.map(({ filename, url }) => ({
      title: filename.replace(/\.[^.]+$/, "") || "Photo",
      key: "builtin:" + filename,
      url: publicImageUrl(url, "screensavers", "thumbnail") ?? url,
      deletable: true,
      kind: "builtin" as const,
      filename,
    })),
  ], [accountId, wallpapers, builtinImages, locationImages]);

  async function upload(file: File) {
    if (scope.accountId !== accountId || !isCurrentAccountScope(scope)) return;
    setUploading(true);
    setError("");
    try {
      await uploadWallpaper(file, scope);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t upload photo.");
    } finally {
      setUploading(false);
    }
  }

  async function remove(photo: Photo) {
    if (deletingKey || scope.accountId !== accountId || !isCurrentAccountScope(scope)) return;
    setDeletingKey(photo.key);
    setError("");
    try {
      if (photo.kind === "builtin" && photo.filename) {
        await removeBuiltinWallpaper(photo.filename, scope);
      } else if (photo.kind === "wallpaper") {
        await deleteWallpaper(photo.key, scope);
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
    onSelectWallpaper(photo.key);
  }

  return (
    <PanelSurface className="profile-photo-album">
      <PanelHeader
        leading={
          <PanelNavButton direction="back" aria-label="Back to Profile" title="Back" onClick={onBack} />
        }
        title="Photos"
      />
      {error && <PanelIssue message={error} onDismiss={() => setError("")} />}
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
              <PersonalImageUpload
                shape="square"
                className="profile-photo-album__upload"
                placeholderIcon="photo"
                placeholderSize={28}
                aria-label="Upload photo"
                title="Upload"
                loading={uploading}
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
      </PanelBody>
    </PanelSurface>
  );
});
