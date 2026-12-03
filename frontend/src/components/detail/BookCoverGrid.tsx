import { PdfCover } from "../PdfCover";
import { PanelImageUpload, PanelSelectionMark } from "../../ui/panel";
import type { MetadataCandidate, PdfCoverPage } from "../../services/personalCatalogue";

export type CoverCandidate = { id: string; source: string | File; label: string; pdfPage?: PdfCoverPage; match?: MetadataCandidate };

export function BookCoverGrid({ candidates, selected, disabled, onSelect, onUpload }: {
  candidates: CoverCandidate[];
  selected?: CoverCandidate;
  disabled: boolean;
  onSelect: (cover: CoverCandidate) => void;
  onUpload: (file: File) => void;
}) {
  const covers = new Map<string, CoverCandidate>();
  for (const cover of candidates) {
    if (!covers.has(cover.id)) covers.set(cover.id, cover);
  }
  if (selected && !covers.has(selected.id)) covers.set(selected.id, selected);

  return (
    <div className="personal-book-info__cover-grid" role="group" aria-label="Cover candidates">
      <PanelImageUpload shape="cover" aria-label="Upload cover" title="Upload cover"
        disabled={disabled} onSelect={onUpload} />
      {Array.from(covers.values(), (cover) => {
        const isSelected = cover.id === selected?.id;
        return (
          <button key={cover.id} type="button"
            className="personal-book-info__cover-choice" aria-label={cover.label} title={cover.label}
            aria-pressed={isSelected} disabled={disabled} onClick={() => onSelect(cover)}>
            <PdfCover source={cover.source} />
            {isSelected && <PanelSelectionMark />}
          </button>
        );
      })}
    </div>
  );
}
