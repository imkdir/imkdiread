import type { PdfCoverPage } from "../../domain/catalogue";
import type { MetadataCandidate } from "../../application/catalogueRecords";
import { useState, type ReactNode } from "react";
import { AppIcon } from "../AppIcon";
import { usePersonalImage } from "../../hooks/usePersonalImage";
import { PanelImageUpload, PanelSelectionMark, SkeletonStatus } from "../../ui/panel";
import { resolveApiUrl } from "../../utils/APIClient";


export type CoverCandidate = { id: string; source: string | File; label: string; pdfPage?: PdfCoverPage; hostedPdfPage?: { file: string | File; page: number }; match?: MetadataCandidate };

function CoverTileImage({ source }: { source: string | File }) {
  const url = usePersonalImage(source);
  const [loadedUrl, setLoadedUrl] = useState<string>();
  const [failedUrl, setFailedUrl] = useState<string>();
  const ready = Boolean(url && loadedUrl === url && failedUrl !== url);
  const failed = Boolean(url && failedUrl === url);

  return (
    <>
      {!ready && !failed && <span className="personal-book-info__cover-loading" aria-hidden="true" />}
      {url && !failed && (
        <img
          className={`personal-book-info__cover-img${ready ? " is-loaded" : ""}`}
          src={url}
          alt=""
          decoding="async"
          onLoad={() => setLoadedUrl(url)}
          onError={() => setFailedUrl(url)}
        />
      )}
    </>
  );
}

export function BookCoverGrid({ candidates, selected, disabled, skeletonCount = 0, primaryTiles, additionalTiles, trailingTile, onSelect, onUpload, onClearCover }: {
  candidates: CoverCandidate[];
  selected?: CoverCandidate;
  disabled: boolean;
  skeletonCount?: number;
  primaryTiles?: ReactNode;
  additionalTiles?: ReactNode;
  trailingTile?: ReactNode;
  onSelect?: (cover: CoverCandidate) => void;
  onUpload: (file: File) => void;
  onClearCover?: () => void;
}) {
  const covers = new Map<string, CoverCandidate>();
  for (const cover of candidates) {
    if (!covers.has(cover.id)) covers.set(cover.id, cover);
  }
  // A saved cover is selection state, not an additional candidate. Compare
  // the actual source (including its version query) rather than guessing from
  // book metadata or a visually similar image.
  const matching = selected?.source ? Array.from(covers.values()).find((cover) =>
    cover.source && (cover.source === selected.source || (
      typeof cover.source === "string" && typeof selected.source === "string" &&
      resolveApiUrl(cover.source) === resolveApiUrl(selected.source)
    ))) : undefined;
  const uploadPreview = matching ? undefined : selected?.source || undefined;

  return (
    <>
      {skeletonCount > 0 && <SkeletonStatus label="Loading covers" />}
      <div className={`personal-book-info__cover-grid${primaryTiles ? " personal-book-info__cover-grid--three" : ""}`} role="group" aria-label="Covers" aria-busy={skeletonCount > 0 || undefined}>
        <div className="personal-book-info__cover-upload">
          <PanelImageUpload shape="cover" source={uploadPreview} aria-label={uploadPreview ? "Current cover — upload replacement" : "Upload cover"} title="Upload"
            disabled={disabled} onSelect={onUpload} />
          {uploadPreview && (onClearCover ? (
            <button type="button" className="file-cover-clear" aria-label="Clear file cover" title="Clear cover" disabled={disabled} onClick={onClearCover}>
              <PanelSelectionMark />
            </button>
          ) : <PanelSelectionMark />)}
        </div>
        {primaryTiles}
        {additionalTiles}
        {Array.from(covers.values(), (cover) => {
          const isSelected = cover.id === matching?.id;
          return (
            <button key={cover.id} type="button"
              className="personal-book-info__cover-choice" aria-label={cover.label} title={cover.label}
              aria-pressed={isSelected} disabled={disabled} onClick={() => onSelect?.(cover)}>
              {cover.source ? <CoverTileImage source={cover.source} /> : (
                <span className="personal-book-info__cover-fallback">
                  <AppIcon name="book-closed" size={24} />
                  <span>{cover.match?.work.title ?? cover.label}</span>
                </span>
              )}
              {isSelected && <PanelSelectionMark />}
            </button>
          );
        })}
        {Array.from({ length: skeletonCount }, (_, index) => (
          <div key={`skeleton-${index}`} className="personal-book-info__cover-skeleton" aria-hidden="true" />
        ))}
        {trailingTile}
      </div>
    </>
  );
}
