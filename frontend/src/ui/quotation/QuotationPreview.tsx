import type { Ref } from "react";
import { DropCap } from "../typography/DropCap";
import "./QuotationPreview.css";

export function QuotationTextPreview({ text }: { text: string }) {
  return <blockquote className="reader-prose reader-quote-preview"><DropCap text={text} /></blockquote>;
}

export function QuotationReadingPreview({ text, url, containerRef, imageRef, onOpenPage, onError }: {
  text: string; url?: string; containerRef?: Ref<HTMLDivElement>; imageRef?: Ref<HTMLImageElement>;
  onOpenPage?: () => void; onError: () => void;
}) {
  const image = url ? <img ref={imageRef} className="reader-quotes__preview" src={url} alt={text} onError={onError} /> : null;
  return <div ref={containerRef} className="reader-prose reader-quotes__reading-text">
    {image ? (onOpenPage ? <button type="button" className="reader-quotes__preview-frame" onClick={onOpenPage} aria-label="Open quoted PDF page">{image}</button>
      : <div className="reader-quotes__preview-frame">{image}</div>) : <DropCap text={text} />}
  </div>;
}

export function QuotationArtwork({ url, text, title, onError }: {
  url?: string; text: string; title: string; onError: () => void;
}) {
  return url ? <img className="quote-note__image" src={url} alt="" draggable={false} onError={onError} />
    : <span className="quote-note__fallback"><span>{text}</span><small>{title}</small></span>;
}
