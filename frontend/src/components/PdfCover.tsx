import { useCallback, useRef } from "react";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { useImageVisibility } from "../hooks/useImageVisibility";
import { resolveApiUrl } from "../utils/APIClient";
import { PdfArtwork } from "../ui/artwork/PdfArtwork";
import { useArtworkFallback } from "../ui/artwork/useArtworkState";

function coverThumbnail(source: string) {
  if (!source.startsWith("/imgs/covers/") && !/^https?:\/\//i.test(source)) return source;
  const api = new URL(resolveApiUrl("/"), window.location.href);
  let url: URL;
  try { url = new URL(resolveApiUrl(source), api); } catch { return source; }
  const coverPath = api.pathname.replace(/\/$/, "") + "/imgs/covers/";
  if (url.origin !== api.origin || !url.pathname.startsWith(coverPath)) return source;
  url.searchParams.set("size", "thumbnail");
  return url.href;
}

export function PdfCover({ source, className, fallback, eager = false, deferFallback = false, fallbackActive = true }: { source?: string | File; className?: string; fallback?: string; eager?: boolean; deferFallback?: boolean; fallbackActive?: boolean }) {
  const image = useRef<SVGSVGElement | HTMLImageElement | null>(null);
  const setImage = useCallback((element: SVGSVGElement | HTMLImageElement | null) => { image.current = element; }, []);
  const { hasFailed, reject, select } = useArtworkFallback();
  const privateSource = typeof source === "string" && source.startsWith("/api/");
  const privateFallback = fallback !== source && fallback?.startsWith("/api/") ? fallback : undefined;
  const visible = useImageVisibility(image, !eager && (privateSource || Boolean(privateFallback)));
  const primary = !eager && typeof source === "string" ? coverThumbnail(source) : source;
  const url = usePersonalImage(privateSource && !visible ? undefined : primary);
  const loadedFallback = usePersonalImage(visible && (!url || hasFailed(url)) ? privateFallback : undefined);
  const publicFallback = !eager && fallback ? coverThumbnail(fallback) : fallback;
  const fallbackUrl = fallback === source ? undefined : privateFallback ? loadedFallback : publicFallback;
  const selected = select(url, fallbackUrl);
  if (selected) {
    return <img ref={setImage} className={className} src={selected} alt="" loading={eager ? "eager" : "lazy"} decoding="async" onError={() => reject(selected)} />;
  }
  return <PdfArtwork imageRef={setImage} className={className} deferred={deferFallback} active={fallbackActive} />;
}
