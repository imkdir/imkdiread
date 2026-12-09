import { useAuth } from "./AuthContext";
import { createAccountController, isCurrentAccountScope, type AccountScope } from "../application/accountScope";
import { useEffect, useRef, useState } from "react";
import { requestBody } from "../utils/APIClient";
import type { QuotePreviewKind } from "../services/quoteConversationService";
import { DropCap } from "../ui/typography/DropCap";

export type QuoteShareOrigin = { image: HTMLImageElement; blob: Blob; kind: QuotePreviewKind };
const decodedPreviews = new WeakMap<HTMLImageElement, Omit<QuoteShareOrigin, "image"> & { scope: AccountScope }>();
export function cachedQuoteShareOrigin(panel: HTMLElement | null, quoteId: number): QuoteShareOrigin | undefined {
  const image = panel?.querySelector<HTMLImageElement>(`[data-quote-id="${quoteId}"] .reader-quotes__preview`);
  if (!image?.complete || !image.naturalWidth || !panel) return;
  const rect = image.getBoundingClientRect();
  const bounds = panel.getBoundingClientRect();
  if (!rect.width || !rect.height || rect.bottom <= Math.max(0, bounds.top) ||
      rect.top >= Math.min(innerHeight, bounds.bottom) || rect.right <= Math.max(0, bounds.left) ||
      rect.left >= Math.min(innerWidth, bounds.right)) return;
  const cached = decodedPreviews.get(image);
  if (cached && isCurrentAccountScope(cached.scope)) return { image, blob: cached.blob, kind: cached.kind };
}

// Text is the default, including while a cache-only lookup is pending.
// Only intersecting cards request data; leaving the panel aborts body reads
// and releases all object URLs. No public preview/generation API is used.
export function CachedQuotePreview({ quoteId, text, enabled, onOpenPage }: { quoteId: number; text: string; enabled: boolean; onOpenPage?: () => void }) {
  const { scope } = useAuth();
  const element = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{ url: string; blob: Blob; kind: QuotePreviewKind }>();
  const url = preview?.url;
  const registerImage = (image: HTMLImageElement | null) => {
    if (image && preview) decodedPreviews.set(image, { blob: preview.blob, kind: preview.kind, scope });
  };
  useEffect(() => {
    if (!enabled || !element.current) return;
    const controller = createAccountController(scope);
    let objectUrl: string | undefined;
    const release = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
    };
    controller.signal.addEventListener("abort", release, { once: true });
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || !isCurrentAccountScope(scope) || controller.signal.aborted) return;
      observer.disconnect();
      void requestBody(`/api/quote-share/${quoteId}/cached.png`, { signal: controller.signal }, async (response) => {
        if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) return undefined;
        const kind = response.headers.get("X-Plato-Preview-Kind");
        if (kind !== "pdf-excerpt") return undefined;
        return { blob: await response.blob(), kind: kind as QuotePreviewKind };
      }).then((cached) => {
        if (!cached || controller.signal.aborted || !isCurrentAccountScope(scope)) return;
        objectUrl = URL.createObjectURL(cached.blob);
        setPreview({ url: objectUrl, blob: cached.blob, kind: cached.kind });
      }).catch(() => { /* Text remains the fallback. */ });
    });
    observer.observe(element.current);
    return () => {
      observer.disconnect();
      controller.abort();
      release();
      setPreview(undefined);
    };
  }, [enabled, quoteId, scope]);
  return <div ref={element} className="reader-prose reader-quotes__reading-text">
    {enabled && url ? (onOpenPage ? <button type="button" className="reader-quotes__preview-frame" onClick={onOpenPage} aria-label="Open quoted PDF page">
      <img ref={registerImage} className="reader-quotes__preview" src={url} alt={text} onError={() => setPreview(undefined)} />
    </button> : <div className="reader-quotes__preview-frame">
      <img ref={registerImage} className="reader-quotes__preview" src={url} alt={text} onError={() => setPreview(undefined)} />
    </div>) : <DropCap text={text} />}
  </div>;
}
