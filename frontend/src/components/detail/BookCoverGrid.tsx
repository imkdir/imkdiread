import { PersonalImageUpload } from "../PersonalImageUpload";
import type { PdfCoverPage } from "../../domain/catalogue";
import type { MetadataCandidate } from "../../application/catalogueRecords";
import { type ReactNode } from "react";
import { ArtworkChoice, ArtworkChoiceFallback, ArtworkChoiceImage, ArtworkSelectionGrid, ArtworkUploadChoice } from "../../ui/artwork/ArtworkSelection";
import { usePersonalImage } from "../../hooks/usePersonalImage";
import { resolveApiUrl } from "../../utils/APIClient";


export type CoverCandidate = { id: string; source: string | File; label: string; pdfPage?: PdfCoverPage; hostedPdfPage?: { file: string | File; page: number }; match?: MetadataCandidate };

function CoverTileImage({ source }: { source: string | File }) {
  const url = usePersonalImage(source);
  return <ArtworkChoiceImage url={url} />;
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

  return <ArtworkSelectionGrid threeColumns={Boolean(primaryTiles)} skeletonCount={skeletonCount} trailingTile={trailingTile}>
    <ArtworkUploadChoice hasSource={Boolean(uploadPreview)} disabled={disabled} onClear={onClearCover}
      upload={<PersonalImageUpload shape="cover" source={uploadPreview} aria-label={uploadPreview ? "Current cover — upload replacement" : "Upload cover"} title="Upload" disabled={disabled} onSelect={onUpload} />} />
    {primaryTiles}
    {additionalTiles}
    {Array.from(covers.values(), (cover) => (
      <ArtworkChoice key={cover.id} label={cover.label} selected={cover.id === matching?.id}
        disabled={disabled} onSelect={() => onSelect?.(cover)}>
        {cover.source ? <CoverTileImage source={cover.source} /> : <ArtworkChoiceFallback title={cover.match?.work.title ?? cover.label} />}
      </ArtworkChoice>
    ))}
  </ArtworkSelectionGrid>;
}
