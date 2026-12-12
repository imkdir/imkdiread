import { useCallback, useRef } from "react";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { publicImageUrl } from "../utils/publicImageUrl";
import { PdfArtwork, ProgressiveArtwork, useArtworkFallback, useImageVisibility } from "../ui/artwork";

export function PdfCover({ source, className, fallback, eager = false, deferFallback = false, fallbackActive = true }: { source?: string | File; className?: string; fallback?: string; eager?: boolean; deferFallback?: boolean; fallbackActive?: boolean }) {
  const image = useRef<SVGSVGElement | HTMLImageElement | null>(null);
  const setImage = useCallback((element: SVGSVGElement | HTMLImageElement | null) => { image.current = element; }, []);
  const { hasFailed, reject, select } = useArtworkFallback();
  const privateSource = typeof source === "string" && source.startsWith("/api/");
  const privateFallback = fallback !== source && fallback?.startsWith("/api/") ? fallback : undefined;
  const visible = useImageVisibility(image, !eager && (privateSource || Boolean(privateFallback)));
  const primary = !eager && typeof source === "string" ? publicImageUrl(source, "covers", "thumbnail") ?? source : source;
  const url = usePersonalImage(privateSource && !visible ? undefined : primary);
  const loadedFallback = usePersonalImage(visible && (!url || hasFailed(url)) ? privateFallback : undefined);
  const publicFallback = !eager ? publicImageUrl(fallback, "covers", "thumbnail") ?? fallback : fallback;
  const fallbackUrl = fallback === source ? undefined : privateFallback ? loadedFallback : publicFallback;
  const selected = select(url, fallbackUrl);
  if (selected) {
    const preview = eager ? publicImageUrl(selected, "covers", "preview") : undefined;
    const original = preview ? publicImageUrl(selected, "covers", "original") ?? selected : selected;
    return <ProgressiveArtwork key={selected} ref={setImage} className={className} src={original} preview={preview}
      alt="" loading={eager ? "eager" : "lazy"} decoding="async" onError={() => reject(selected)} />;
  }
  return <PdfArtwork imageRef={setImage} className={className} deferred={deferFallback} active={fallbackActive} />;
}
