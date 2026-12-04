import { useEffect, useId, useRef, useState } from "react";
import { requestQuoteSharePreview, type QuoteSharePreview } from "../services/quoteConversationService";
import { PanelButton, SkeletonBlock } from "../ui/panel";
import "./QuoteSharePreviewDialog.css";

export function QuoteSharePreviewDialog({ quoteId, onClose }: { quoteId: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<QuoteSharePreview>();
  const [image, setImage] = useState<{ url: string; kind: string | null }>();
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let imageUrl: string | undefined;
    void (async () => {
      try {
        const share = await requestQuoteSharePreview(quoteId, controller.signal);
        if (controller.signal.aborted) return;
        setPreview(share);
        const response = await fetch(share.imageUrl, {
          signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
        });
        if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) {
          throw new Error("Couldn’t render the preview.");
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        imageUrl = URL.createObjectURL(blob);
        setImage({ url: imageUrl, kind: response.headers.get("X-Plato-Preview-Kind") });
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Couldn’t load the preview.");
      }
    })();
    return () => {
      controller.abort();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [attempt, quoteId]);

  async function copyLink() {
    if (!preview) return;
    try {
      await navigator.clipboard.writeText(preview.url);
      setCopyStatus("Link copied");
    } catch {
      setCopyStatus("Select the link below to copy it.");
    }
  }

  return (
    <dialog ref={dialog} className="quote-share-preview" aria-labelledby={titleId} onClose={onClose}
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
      <header className="quote-share-preview__header">
        <h2 id={titleId}>Share quote</h2>
        <PanelButton variant="icon" icon="close" aria-label="Close share preview" onClick={onClose} autoFocus />
      </header>
      {error ? (
        <div className="quote-share-preview__error">
          <p role="alert">{error}</p>
          <PanelButton variant="bordered" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Retry</PanelButton>
        </div>
      ) : (
        <div className="quote-share-preview__card" aria-busy={!image}>
          {image ? <img src={image.url} alt="Quote link preview" /> : <SkeletonBlock className="quote-share-preview__skeleton" />}
          {preview && (
            <div className="quote-share-preview__details">
              <strong>{preview.title}</strong>
              <span>{new URL(preview.url).host}</span>
            </div>
          )}
        </div>
      )}
      {import.meta.env.DEV && image?.kind && <p className="quote-share-preview__debug">Renderer · {image.kind}</p>}
      <footer className="quote-share-preview__footer">
        <span role="status">{copyStatus}</span>
        <PanelButton variant="bordered" onClick={() => void copyLink()} disabled={!preview || !image}>Copy link</PanelButton>
      </footer>
      {preview && copyStatus.startsWith("Select") && (
        <input className="reader-panel-search" aria-label="Share URL" value={preview.url} readOnly onFocus={(event) => event.target.select()} />
      )}
    </dialog>
  );
}
