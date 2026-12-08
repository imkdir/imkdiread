import { AppIcon } from "../AppIcon";
import "./ReaderFilePreviewTile.css";

/** Shared selector chrome; the owner supplies its own physical-page or captured-page sequence. */
export function PdfPreviewPageBadge({ children, publication = false, title }: { children: string; publication?: boolean; title?: string }) {
  return <span className={`reader-files-grid__page${publication ? " reader-files-grid__page--publication" : ""}`} aria-live="polite" title={title}>{children}</span>;
}

export function PdfPreviewPageControls({ previousLabel = "Previous preview page", previousTitle = "Previous", nextLabel = "Next preview page", nextTitle = "Next", previousDisabled, nextDisabled, onPrevious, onNext, badge }: {
  previousLabel?: string; previousTitle?: string; nextLabel?: string; nextTitle?: string;
  previousDisabled: boolean; nextDisabled: boolean; onPrevious: () => void; onNext: () => void; badge?: string;
}) {
  return <div className="reader-files-grid__navigation" aria-label="Preview page navigation">
    <button type="button" className="reader-files-grid__step reader-files-grid__step--previous" aria-label={previousLabel} title={previousTitle} disabled={previousDisabled} onClick={onPrevious}><AppIcon name="chevron-backward" size={18} /></button>
    <button type="button" className="reader-files-grid__step reader-files-grid__step--next" aria-label={nextLabel} title={nextTitle} disabled={nextDisabled} onClick={onNext}><AppIcon name="chevron-forward" size={18} /></button>
    {badge !== undefined && <PdfPreviewPageBadge>{badge}</PdfPreviewPageBadge>}
  </div>;
}
