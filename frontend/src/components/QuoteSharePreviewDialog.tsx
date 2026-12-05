import { useEffect, useId, useRef, useState } from "react";
import {
  requestQuoteSharePreview,
  markQuoteShareCopied,
  type QuotePreviewKind,
  type QuotePreviewVariant,
  type QuoteSharePreview,
} from "../services/quoteConversationService";
import { PanelButton, PanelFooter, PanelHeader, PanelNavButton, PanelSegmentedControl, SkeletonBlock, type SegmentedOption } from "../ui/panel";
import "./QuoteSharePreviewDialog.css";

const formats: SegmentedOption<QuotePreviewKind>[] = [
  { value: "pdf-excerpt", label: "PDF excerpt", icon: "pdf" },
  { value: "quote-card", label: "Quote card", icon: "quotation" },
];

export function QuoteSharePreviewDialog({ quoteId, onClose }: { quoteId: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<QuoteSharePreview>();
  const [images, setImages] = useState<(QuotePreviewVariant & { objectUrl: string })[]>([]);
  const [selectedKind, setSelectedKind] = useState<QuotePreviewKind>();
  const [error, setError] = useState("");
  const [copy, setCopy] = useState<{ url: string; result: "copied" | "manual" | "unsaved" }>();
  const [copying, setCopying] = useState(false);
  const selected = images.find(({ kind }) => kind === selectedKind) ?? images[0];
  const copyStatus = copy?.url === selected?.url ? copy?.result : undefined;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const objectUrls: string[] = [];
    void (async () => {
      try {
        const share = await requestQuoteSharePreview(quoteId, controller.signal);
        if (controller.signal.aborted) return;
        setPreview(share);
        const variants: QuotePreviewVariant[] = share.variants ?? [
          { kind: "quote-card", url: share.url, imageUrl: share.imageUrl },
        ];
        const results = await Promise.allSettled(variants.map(async (variant) => {
          const response = await fetch(variant.imageUrl, {
            signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
          });
          if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) {
            const detail = import.meta.env.DEV ? await response.json().catch(() => null) : null;
            throw new Error(typeof detail?.error === "string" ? detail.error : "Couldn’t render the preview.");
          }
          const blob = await response.blob();
          controller.signal.throwIfAborted();
          const objectUrl = URL.createObjectURL(blob);
          objectUrls.push(objectUrl);
          return { ...variant, objectUrl };
        }));
        if (controller.signal.aborted) return;
        const available = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
        if (!available.length) {
          const fallback = results.at(-1);
          throw fallback?.status === "rejected" ? fallback.reason : new Error("Couldn’t render the preview.");
        }
        setImages(available);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Couldn’t load the preview.");
      }
    })();
    return () => {
      controller.abort();
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [attempt, quoteId]);

  async function copyLink() {
    if (!selected || copying) return;
    const accountToken = localStorage.getItem("token");
    setCopying(true);
    try {
      await navigator.clipboard.writeText(selected.url);
    } catch {
      setCopy({ url: selected.url, result: "manual" });
      setCopying(false);
      return;
    }
    try {
      await markQuoteShareCopied(quoteId, selected.url, selected.kind, accountToken);
      setCopy({ url: selected.url, result: "copied" });
    } catch {
      setCopy({ url: selected.url, result: "unsaved" });
    } finally {
      setCopying(false);
    }
  }

  return (
    <dialog ref={dialog} className="quote-share-preview" aria-labelledby={titleId} onClose={onClose}
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
      <PanelHeader className="quote-share-preview__header"
        title={<span id={titleId}>Share quote</span>}
        trailing={<PanelNavButton direction="close" aria-label="Close share preview" onClick={onClose} autoFocus />} />
      {error ? (
        <div className="quote-share-preview__error">
          <p role="alert">{error}</p>
          <PanelButton variant="bordered" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Retry</PanelButton>
        </div>
      ) : (
        <div className="quote-share-preview__card" aria-busy={!selected}>
          {selected ? <img src={selected.objectUrl} alt="Quote link preview" /> : <SkeletonBlock className="quote-share-preview__skeleton" />}
          {preview && (
            <div className="quote-share-preview__details">
              <strong>{preview.publicationTitle || preview.title}</strong>
              {preview.attribution && <span>{preview.attribution}</span>}
              <span>{new URL(preview.url).host}</span>
            </div>
          )}
        </div>
      )}
      <PanelFooter className="quote-share-preview__footer" leading={<div className="quote-share-preview__controls">
          {selected && images.length > 1 && (
            <PanelSegmentedControl options={formats} value={selected.kind} aria-label="Preview format"
              onChange={(kind) => { setSelectedKind(kind); setCopy(undefined); }} />
          )}
          <span role="status">{copyStatus === "copied" ? "Shared" : copyStatus === "unsaved" ? "Link copied, but shared state could not be saved. Copy again to retry." : copyStatus === "manual" ? "Select the link below to copy it." : ""}</span>
        </div>} trailing={<PanelButton variant="bordered" onClick={() => void copyLink()} disabled={!selected || copying}>Copy link</PanelButton>} />
      {selected && copyStatus === "manual" && (
        <input className="reader-panel-search" aria-label="Share URL" value={selected.url} readOnly onFocus={(event) => event.target.select()} />
      )}
    </dialog>
  );
}
