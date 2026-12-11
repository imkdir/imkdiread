import { SkeletonBlock, SkeletonLine, SkeletonStatus } from "../panel";
import "./PdfLoadingSkeleton.css";

/** Page dimensions are unknown before the document is admitted. Use a portrait preview, not a fake PDF. */
export function PdfLoadingSkeleton({ label = "Opening PDF", toolbar = false }: { label?: string; toolbar?: boolean }) {
  return <div className="pdf-loading">
    <SkeletonStatus label={label} />
    {toolbar && <div className="pdfjs-viewer__toolbar" data-pane-drag-header="" aria-hidden="true">
      <div className="pdfjs-viewer__toolbar-leading"><span className="pdfjs-viewer__btn"><SkeletonBlock width={16} height={16} /></span></div>
      <div className="pdfjs-viewer__toolbar-group pdfjs-viewer__toolbar-center">
        <span className="pdfjs-viewer__btn"><SkeletonBlock width={16} height={16} /></span>
        <span className="pdfjs-viewer__btn pdfjs-viewer__zoom-label"><SkeletonLine width="3ch" /></span>
        <span className="pdfjs-viewer__btn"><SkeletonBlock width={16} height={16} /></span>
      </div>
      <div className="pdfjs-viewer__toolbar-trailing"><span className="pdfjs-viewer__btn"><SkeletonBlock width={16} height={16} /></span></div>
    </div>}
    <div className="pdf-loading__stage" aria-hidden="true" aria-busy="true">
      <div className="pdf-loading__page">
        <SkeletonLine width="62%" />
        {Array.from({ length: 12 }, (_, i) => <SkeletonLine key={i} width={i % 4 === 3 ? "68%" : "100%"} />)}
      </div>
    </div>
    {toolbar && <div className="pdfjs-viewer__toolbar pdf-loading__footer" aria-hidden="true">
      <div className="pdfjs-viewer__toolbar-leading"><span className="pdfjs-viewer__btn"><SkeletonBlock width={16} height={16} /></span></div>
      <div className="pdfjs-viewer__toolbar-group pdfjs-viewer__toolbar-center">
        <span className="pdfjs-viewer__btn"><SkeletonBlock width={16} height={16} /></span>
        <div className="pdfjs-viewer__page-pair">
          <div className="pdfjs-viewer__page-form"><span className="pdfjs-viewer__page-input"><SkeletonLine width="3ch" /></span></div>
          <span className="pdfjs-viewer__page-total"><span><SkeletonLine width="3ch" /></span></span>
        </div>
        <span className="pdfjs-viewer__btn"><SkeletonBlock width={16} height={16} /></span>
      </div>
      <div className="pdfjs-viewer__toolbar-trailing"><span className="pdfjs-viewer__btn"><SkeletonBlock width={16} height={16} /></span></div>
    </div>}
  </div>;
}
