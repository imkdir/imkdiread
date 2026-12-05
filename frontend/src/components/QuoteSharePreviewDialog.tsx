import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { QuoteShareOrigin } from "./CachedQuotePreview";
import {
  requestQuoteSharePreview,
  markQuoteShareCopied,
  type QuotePreviewKind,
  type QuotePreviewVariant,
  type QuoteSharePreview,
} from "../services/quoteConversationService";
import { PanelButton, PanelSegmentedControl, SkeletonBlock, type SegmentedOption } from "../ui/panel";
import { AppIcon } from "./AppIcon";
import { flyQuotePreview, playShareAnimation, type QuoteShareDestination } from "./quoteShareTransition";
import "./QuoteSharePreviewDialog.css";

const formats: SegmentedOption<QuotePreviewKind>[] = [
  { value: "pdf-excerpt", label: "PDF excerpt", icon: "pdf" },
  { value: "quote-card", label: "Quote card", icon: "quotation" },
];

export function QuoteSharePreviewDialog({ quoteId, origin, onClose, onShared }: { quoteId: number; origin?: QuoteShareOrigin; onClose: () => void; onShared?: QuoteShareDestination }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const sourceImage = useRef<HTMLImageElement>(null);
  const session = useRef<AbortController | null>(null);
  const copyingRef = useRef(false);
  const [confirmation, setConfirmation] = useState<"flip" | "landed">();
  const [opening, setOpening] = useState(Boolean(origin));
  const originVisibility = useRef<(() => void) | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<QuoteSharePreview>();
  const [images, setImages] = useState<(QuotePreviewVariant & { objectUrl: string })[]>([]);
  const [selectedKind, setSelectedKind] = useState<QuotePreviewKind>();
  const [error, setError] = useState("");
  const [copy, setCopy] = useState<{ url: string; result: "manual" | "unsaved" }>();
  const [copying, setCopying] = useState(false);
  const selected = images.find(({ kind }) => kind === selectedKind) ?? images[0];
  const copyStatus = copy?.url === selected?.url ? copy?.result : undefined;

  useLayoutEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    const element = dialog.current;
    if (element && !element.open) {
      element.showModal();
      element.focus({ preventScroll: true });
    }
    return () => { controller.abort(); originVisibility.current?.(); originVisibility.current = null; session.current = null; copyingRef.current = false; };
  }, []);

  useEffect(() => {
    if (!confirmation) return;
    const timer = window.setTimeout(() => closeRef.current(), 2000);
    return () => window.clearTimeout(timer);
  }, [confirmation]);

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
        const existing = origin && attempt === 0 ? variants.find((variant) => variant.kind === origin.kind) : undefined;
        const seeded = existing && origin ? { ...existing, objectUrl: URL.createObjectURL(origin.blob) } : undefined;
        if (seeded) {
          objectUrls.push(seeded.objectUrl);
          setSelectedKind(seeded.kind);
          setImages([seeded]);
        } else setOpening(false);
        const results = await Promise.allSettled(variants.filter((variant) => variant.kind !== seeded?.kind).map(async (variant) => {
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
        const available = [...(seeded ? [seeded] : []), ...results.flatMap((result) => result.status === "fulfilled" ? [result.value] : [])];
        if (!available.length) {
          const fallback = results.at(-1);
          throw fallback?.status === "rejected" ? fallback.reason : new Error("Couldn’t render the preview.");
        }
        setImages(available);
      } catch (failure) {
        if (!controller.signal.aborted) { setOpening(false); setError(failure instanceof Error ? failure.message : "Couldn’t load the preview."); }
      }
    })();
    return () => {
      controller.abort();
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [attempt, quoteId, origin]);

  useEffect(() => {
    if (!opening || !origin || !selected || selected.kind !== origin.kind || !preview) return;
    const element = dialog.current;
    const image = sourceImage.current;
    const signal = session.current?.signal;
    if (!element || !image || !signal) return;
    // Decode the cached bytes before measuring; a layout shift must not change
    // the end frame midway through the reverse flight.
    void (async () => {
      try {
        await image.decode();
        if (signal.aborted) return;
        await flyQuotePreview(element, origin.image, image, signal, {
          reverse: true,
          begin: () => {
            const previous = origin.image.style.visibility;
            origin.image.style.visibility = "hidden";
            originVisibility.current = () => { origin.image.style.visibility = previous; };
          },
          land: () => flushSync(() => setOpening(false)),
        });
      } catch { if (!signal.aborted) setOpening(false); }
    })();
  }, [opening, origin, selected?.objectUrl, preview]);

  async function copyLink() {
    const signal = session.current?.signal;
    if (!selected || !signal || signal.aborted || opening || copyingRef.current) return;
    const accountToken = localStorage.getItem("token");
    copyingRef.current = true;
    setCopying(true);
    try {
      await navigator.clipboard.writeText(selected.url);
    } catch {
      if (!signal.aborted) {
        setCopy({ url: selected.url, result: "manual" });
        copyingRef.current = false;
        setCopying(false);
      }
      return;
    }
    try {
      await markQuoteShareCopied(quoteId, selected.url, selected.kind, accountToken);
    } catch {
      if (!signal.aborted) {
        setCopy({ url: selected.url, result: "unsaved" });
        copyingRef.current = false;
        setCopying(false);
      }
      return;
    }
    if (signal.aborted) return;
    if (localStorage.getItem("token") !== accountToken) { closeRef.current(); return; }
    const target = await onShared?.({ quoteId, kind: selected.kind, signal }).catch(() => null);
    if (signal.aborted) { target?.release(); return; }
    if (localStorage.getItem("token") !== accountToken) { target?.release(); closeRef.current(); return; }
    if (target && dialog.current && card.current && sourceImage.current) {
      const element = dialog.current;
      try {
        await flyQuotePreview(element, sourceImage.current, target.image, signal, {
          begin: () => { element.dataset.transferring = "true"; },
          land: () => {
            target.release();
            // Never restore the old card. Replace it while the flight is still
            // covering its destination, then remove the flight in the helper.
            flushSync(() => setConfirmation("landed"));
            delete element.dataset.transferring;
          },
        });
      } catch { if (!signal.aborted) { flushSync(() => setConfirmation("landed")); delete element.dataset.transferring; } }
      finally { target.release(); }
      return;
    }
    target?.release();
    if (card.current) {
      await playShareAnimation(card.current, [
        { transform: "perspective(900px) rotateY(0deg) scale(1)", opacity: 1 },
        { transform: "perspective(900px) rotateY(90deg) scale(.4)", opacity: 0 },
      ], { duration: 240, easing: "ease-in", fill: "forwards" }, signal);
    }
    if (!signal.aborted) setConfirmation("flip");
  }

  return (
    <dialog ref={dialog} className={`quote-share-preview${confirmation ? ` quote-share-preview--confirmed quote-share-preview--${confirmation}` : ""}`} data-opening={opening ? "true" : undefined} aria-label={confirmation ? "Link Copied!" : "Share quote"} onClose={onClose}
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
      {confirmation ? <div className="quote-share-preview__confirmation" role="status">
        <strong>Link Copied!</strong>
        <span className="quote-share-preview__check" aria-hidden="true"><AppIcon name="check" size={36} /></span>
      </div> : <div ref={card} className="quote-share-preview__card" aria-busy={copying || (!selected && !error)}>
        {error ? (
          <div className="quote-share-preview__error">
            <p role="alert">{error}</p>
            <PanelButton variant="bordered" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Retry</PanelButton>
          </div>
        ) : (
          <>
            {selected ? <img ref={sourceImage} src={selected.objectUrl} alt="Quote link preview" /> : <SkeletonBlock className="quote-share-preview__skeleton" />}
            {preview && (
              <div className="quote-share-preview__details">
                <strong>{preview.publicationTitle || preview.title}</strong>
                {preview.attribution && <span>{preview.attribution}</span>}
                <span>{new URL(preview.url).host}</span>
              </div>
            )}
          </>
        )}
        <div className="quote-share-preview__feedback" role="status">
          {copyStatus === "unsaved" ? "Link copied, but shared state could not be saved. Copy again to retry." : copyStatus === "manual" ? "Select the link below to copy it." : ""}
        </div>
        {selected && copyStatus === "manual" && (
          <input className="reader-panel-search quote-share-preview__manual" aria-label="Share URL" value={selected.url} readOnly onFocus={(event) => event.target.select()} />
        )}
        <div className="quote-share-preview__overlay quote-share-preview__overlay--top">
          {selected && images.length > 1 && (
            <PanelSegmentedControl options={formats} value={selected.kind} aria-label="Preview format"
              onChange={(kind) => { if (!copyingRef.current) { setSelectedKind(kind); setCopy(undefined); } }} />
          )}
          <PanelButton className="quote-share-preview__close" variant="icon" bordered icon="close" aria-label="Close share preview" title="Close" onClick={onClose} />
        </div>
        {selected && (
          <div className="quote-share-preview__overlay quote-share-preview__overlay--bottom">
            <PanelButton variant="icon" bordered icon="paper-plane" aria-label="Copy link" title="Copy link" onClick={() => void copyLink()} disabled={copying} />
          </div>
        )}
      </div>}
    </dialog>
  );
}
