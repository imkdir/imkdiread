import { useEffect, useRef, useState } from "react";
import { requestBody } from "../utils/APIClient";
import type { QuotePreviewKind } from "../services/quoteConversationService";
import { OpeningWord } from "./OpeningWord";

export type QuoteShareOrigin = { image: HTMLImageElement; blob: Blob; kind: QuotePreviewKind };
const decodedPreviews = new WeakMap<HTMLImageElement, Omit<QuoteShareOrigin, "image">>();
export function cachedQuoteShareOrigin(panel: HTMLElement | null, quoteId: number): QuoteShareOrigin | undefined {
  const image = panel?.querySelector<HTMLImageElement>(`[data-quote-id="${quoteId}"] .reader-quotes__preview`);
  if (!image?.complete || !image.naturalWidth || !panel) return;
  const rect = image.getBoundingClientRect();
  const bounds = panel.getBoundingClientRect();
  if (!rect.width || !rect.height || rect.bottom <= Math.max(0, bounds.top) ||
      rect.top >= Math.min(innerHeight, bounds.bottom) || rect.right <= Math.max(0, bounds.left) ||
      rect.left >= Math.min(innerWidth, bounds.right)) return;
  const cached = decodedPreviews.get(image);
  if (cached) return { image, ...cached };
}

// Text is the default, including while a cache-only lookup is pending.
// Only intersecting cards request data; leaving the panel aborts body reads
// and releases all object URLs. No public preview/generation API is used.
export function CachedQuotePreview({ quoteId, text, enabled, onOpenPage }: { quoteId: number; text: string; enabled: boolean; onOpenPage?: () => void }) {
  const element = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{ url: string; blob: Blob; kind: QuotePreviewKind }>();
  const url = preview?.url;
  const registerImage = (image: HTMLImageElement | null) => {
    if (image && preview) decodedPreviews.set(image, { blob: preview.blob, kind: preview.kind });
  };
  useEffect(() => {
    if (!enabled || !element.current) return;
    const controller = new AbortController();
    const token = localStorage.getItem("token");
    let objectUrl: string | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void requestBody(`/api/quote-share/${quoteId}/cached.png`, { signal: controller.signal }, async (response) => {
        if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) return undefined;
        const kind = response.headers.get("X-Plato-Preview-Kind");
        if (kind !== "pdf-excerpt" && kind !== "quote-card") return undefined;
        return { blob: await response.blob(), kind: kind as QuotePreviewKind };
      }).then((cached) => {
        if (!cached || controller.signal.aborted || localStorage.getItem("token") !== token) return;
        objectUrl = URL.createObjectURL(cached.blob);
        setPreview({ url: objectUrl, blob: cached.blob, kind: cached.kind });
      }).catch(() => { /* Text remains the fallback. */ });
    });
    observer.observe(element.current);
    return () => {
      observer.disconnect();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setPreview(undefined);
    };
  }, [enabled, quoteId]);
  return <div ref={element} className="reader-prose reader-quotes__reading-text">
    {enabled && url ? (onOpenPage ? <button type="button" className="reader-quotes__preview-frame" onClick={onOpenPage} aria-label="Open quoted PDF page">
      <img ref={registerImage} className="reader-quotes__preview" src={url} alt={text} onError={() => setPreview(undefined)} />
    </button> : <div className="reader-quotes__preview-frame">
      <img ref={registerImage} className="reader-quotes__preview" src={url} alt={text} onError={() => setPreview(undefined)} />
    </div>) : <OpeningWord text={text} />}
  </div>;
}
