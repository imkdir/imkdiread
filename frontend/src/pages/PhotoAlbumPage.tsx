import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AppIcon } from "../components/AppIcon";
import { usePersonalLibrary } from "../components/PersonalLibraryContext";
import { usePersonalMedia } from "../hooks/usePersonalMedia";
import { itemKey, type LibraryItem } from "../services/personalLibrary";
import "./PhotoAlbumPage.css";

function Photo({ item, thumbnail = false }: { item: LibraryItem; thumbnail?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(!thumbnail);
  const [decodeFailed, setDecodeFailed] = useState(false);
  const result = usePersonalMedia(visible ? item : undefined);
  useEffect(() => {
    const element = ref.current;
    if (!element || visible) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setVisible(true);
      observer.disconnect();
    }, { rootMargin: "100px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);
  return (
    <span className="personal-media__photo" ref={ref}>
      {result?.url && !decodeFailed ? <img src={result.url} alt={thumbnail ? "" : item.title}
        onError={() => setDecodeFailed(true)} loading={thumbnail ? "lazy" : "eager"} /> :
        result?.error || decodeFailed ? <span>{thumbnail ? "Preview unavailable" : result?.error || "This image format couldn’t be previewed in your browser."}</span> :
          <AppIcon name="instagram" size={28} />}
    </span>
  );
}

export function PhotoAlbumPage() {
  const { snapshot } = usePersonalLibrary();
  const [selected, setSelected] = useState<LibraryItem>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [limit, setLimit] = useState(24);
  const photos = snapshot.items.filter(({ media }) => media === "image");
  return (
    <div className="personal-media">
      <header className="personal-media__header"><Link to="/">Home</Link><h1>Photo Album</h1></header>
      {photos.length ? (
        <>
          <ul className="personal-media__grid personal-media__album">
            {photos.slice(0, limit).map((photo) => (
              <li key={itemKey(photo.sourceId, photo.path)}>
                <button type="button" onClick={() => { setSelected(photo); dialog.current?.showModal(); }}>
                  <Photo item={photo} thumbnail />
                  <span>{photo.title}</span>
                </button>
              </li>
            ))}
          </ul>
          {limit < photos.length && <button type="button" onClick={() => setLimit(limit + 24)}>Show more</button>}
        </>
      ) : <div className="personal-media__empty">
        <p>Images in your connected folders appear here.</p>
        <button type="button" onClick={() => window.dispatchEvent(new Event("open-reader-sources"))}>Open Locations</button>
      </div>}
      <dialog ref={dialog} className="personal-media__viewer" onClose={() => setSelected(undefined)}
        onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
        {selected && (
          <>
            <header><h2>{selected.title}</h2><button type="button" onClick={() => dialog.current?.close()}>Close</button></header>
            <Photo item={selected} key={itemKey(selected.sourceId, selected.path)} />
          </>
        )}
      </dialog>
    </div>
  );
}
