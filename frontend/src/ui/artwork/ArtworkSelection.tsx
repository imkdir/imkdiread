import type { ReactNode } from "react";
import { AppIcon } from "../../components/AppIcon";
import { PanelImageUpload, PanelSelectionMark, SkeletonStatus } from "../panel";
import { useArtworkState } from "./useArtworkState";
import "./ArtworkSelection.css";

export function ArtworkSelectionGrid({ threeColumns, skeletonCount = 0, children, trailingTile }: {
  threeColumns?: boolean; skeletonCount?: number; children: ReactNode; trailingTile?: ReactNode;
}) {
  return <>
    {skeletonCount > 0 && <SkeletonStatus label="Loading covers" />}
    <div className={`personal-book-info__cover-grid${threeColumns ? " personal-book-info__cover-grid--three" : ""}`} role="group" aria-label="Covers" aria-busy={skeletonCount > 0 || undefined}>
      {children}
      {Array.from({ length: skeletonCount }, (_, index) => (
        <div key={`skeleton-${index}`} className="personal-book-info__cover-skeleton" aria-hidden="true" />
      ))}
      {trailingTile}
    </div>
  </>;
}

export function ArtworkChoice({ label, selected, disabled, onSelect, children }: {
  label: string; selected: boolean; disabled: boolean; onSelect: () => void; children: ReactNode;
}) {
  return <button type="button" className="personal-book-info__cover-choice" aria-label={label} title={label}
    aria-pressed={selected} disabled={disabled} onClick={onSelect}>
    {children}
    {selected && <PanelSelectionMark />}
  </button>;
}

export function ArtworkChoiceImage({ url }: { url?: string }) {
  const { ready, failed, onLoad, onError } = useArtworkState(url);
  return <>
    {!ready && !failed && <span className="personal-book-info__cover-loading" aria-hidden="true" />}
    {url && !failed && <img className={`personal-book-info__cover-img${ready ? " is-loaded" : ""}`}
      src={url} alt="" decoding="async" onLoad={onLoad} onError={onError} />}
  </>;
}

export function ArtworkChoiceFallback({ title }: { title: string }) {
  return <span className="personal-book-info__cover-fallback">
    <AppIcon name="book-closed" size={24} /><span>{title}</span>
  </span>;
}

export function ArtworkUploadChoice({ source, disabled, onUpload, onClear }: {
  source?: string | File; disabled: boolean; onUpload: (file: File) => void; onClear?: () => void;
}) {
  return <div className="personal-book-info__cover-upload">
    <PanelImageUpload shape="cover" source={source} aria-label={source ? "Current cover — upload replacement" : "Upload cover"} title="Upload"
      disabled={disabled} onSelect={onUpload} />
    {source && (onClear ? <ArtworkClearButton disabled={disabled} onClear={onClear} /> : <PanelSelectionMark />)}
  </div>;
}

export function ArtworkSearchChoice({ pending, disabled, status, onSearch }: {
  pending: boolean; disabled: boolean; status: string; onSearch: () => void;
}) {
  return <button type="button" className="personal-book-info__cover-choice personal-book-info__cover-search"
    data-result={!pending && status ? "true" : undefined}
    aria-label={pending ? "Searching online" : status ? `Search online — ${status}` : "Search online"}
    aria-busy={pending} title={pending ? "Searching online" : status || "Search"}
    disabled={disabled || pending} onClick={onSearch}>
    {pending ? <span className="plato-btn__activity" style={{ width: 28, height: 28 }} aria-hidden="true" /> : <>
      <AppIcon name="search" size={status ? 18 : 28} />
      {status && <span className="personal-book-info__cover-search-result">{status}</span>}
    </>}
  </button>;
}

/** Shared hit target for both uploaded covers and selected PDF pages. */
export function ArtworkClearButton({ className, disabled, onClear }: {
  className?: string; disabled: boolean; onClear: () => void;
}) {
  return <button type="button" className={[className, "file-cover-clear"].filter(Boolean).join(" ")}
    aria-label="Clear file cover" title="Clear cover" disabled={disabled} onClick={onClear}>
    <PanelSelectionMark />
  </button>;
}
