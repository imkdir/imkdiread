import { useEffect, useRef, useState } from "react";
import { requestBody } from "../utils/APIClient";
import { OpeningWord } from "./OpeningWord";

// Text is the default, including while a cache-only lookup is pending.
// Only intersecting cards request data; leaving the panel aborts body reads
// and releases all object URLs. No public preview/generation API is used.
export function CachedQuotePreview({ quoteId, text, enabled, onOpenPage }: { quoteId: number; text: string; enabled: boolean; onOpenPage?: () => void }) {
  const element = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string>();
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
        return response.blob();
      }).then((blob) => {
        if (!blob || controller.signal.aborted || localStorage.getItem("token") !== token) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      }).catch(() => { /* Text remains the fallback. */ });
    });
    observer.observe(element.current);
    return () => {
      observer.disconnect();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setUrl(undefined);
    };
  }, [enabled, quoteId]);
  return <div ref={element} className="reader-prose reader-quotes__reading-text">
    {enabled && url ? (onOpenPage ? <button type="button" className="reader-quotes__preview-frame" onClick={onOpenPage} aria-label="Open quoted PDF page">
      <img className="reader-quotes__preview" src={url} alt={text} onError={() => setUrl(undefined)} />
    </button> : <div className="reader-quotes__preview-frame">
      <img className="reader-quotes__preview" src={url} alt={text} onError={() => setUrl(undefined)} />
    </div>) : <OpeningWord text={text} />}
  </div>;
}
