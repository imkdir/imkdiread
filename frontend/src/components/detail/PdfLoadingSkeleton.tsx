import { SkeletonBlock, SkeletonLine, SkeletonStatus } from "../../ui/panel";
import "./PdfJsViewer.css";
import "./PdfLoadingSkeleton.css";

/** Page dimensions are unknown before the document is admitted. Use a portrait preview, not a fake PDF. */
export function PdfLoadingSkeleton({ label = "Opening PDF", toolbar = false }: { label?: string; toolbar?: boolean }) {
  return <div className="pdf-loading">
    <SkeletonStatus label={label} />
    {toolbar && <div className="pdfjs-viewer__toolbar" aria-hidden="true">
      <div className="pdfjs-viewer__toolbar-group"><SkeletonBlock width={28} height={28} /><SkeletonBlock width={44} height={26} /><SkeletonLine width="3ch" /><SkeletonBlock width={28} height={28} /></div>
      <div className="pdfjs-viewer__toolbar-group"><SkeletonBlock width={28} height={28} /><SkeletonBlock width={48} height={28} /><SkeletonBlock width={28} height={28} /><SkeletonBlock width={28} height={28} /></div>
    </div>}
    <div className="pdf-loading__stage" aria-hidden="true" aria-busy="true">
      <div className="pdf-loading__page">
        <SkeletonLine width="62%" />
        {Array.from({ length: 12 }, (_, i) => <SkeletonLine key={i} width={i % 4 === 3 ? "68%" : "100%"} />)}
      </div>
    </div>
  </div>;
}
