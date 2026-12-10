import { useContext, useEffect, useRef, useState } from "react";
import { usePersonalLibrary, usePdfDocumentStore } from "./PersonalLibraryContext";
import { QuotePageSourceContext } from "./QuotePageSourceContext";
import { loadQuoteThumbnail, resolveQuotePage, pageAttachmentKey, type PageAttachment, type HostedQuoteSources } from "../services/quotePageContext";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { SkeletonBlock } from "../ui/panel";
import { PdfPreviewPageBadge, PdfPreviewPageControls } from "../ui/pdf/PdfPreviewPageControls";

export function QuotePageThumbnail({ reference, workId, onRemove, fallbackSources, selector }: { reference: PageAttachment; workId: string; onRemove?: () => void; fallbackSources?: HostedQuoteSources; selector?: { index: number; count: number; step: (delta: number) => void } }) {
  const { library, snapshot } = usePersonalLibrary();
  const store = usePdfDocumentStore();
  const { current, hosted, thumbnail, openPage } = useContext(QuotePageSourceContext);
  const request = resolveQuotePage(reference, workId, library, current, hosted ?? fallbackSources);
  const source = request?.source, page = request?.page, revision = request?.revision, blob = request?.blob;
  const key = pageAttachmentKey(reference);
  const [image, setImage] = useState<{ key: string; source: typeof source; revision?: string; file: File }>();
  const node = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!node.current || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setVisible(true); observer.disconnect(); } }, { rootMargin: "100px" });
    observer.observe(node.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    setFailed(false);
    if (!source || page === undefined) { setFailed(true); return; }
    void (async () => {
      const file = await loadQuoteThumbnail({ source, page, revision, blob }, library, store, controller.signal,
        thumbnail ? () => thumbnail(reference) : undefined);
      if (!controller.signal.aborted) {
        if (file) setImage({ key, source, revision, file }); else setFailed(true);
      }
    })().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [visible, key, source, page, revision, blob, library, store, thumbnail]);
  const url = usePersonalImage(image?.key === key && image.source === source && image.revision === revision ? image.file : undefined);
  void snapshot;
  return <div ref={node} className={`conv-page-attachment${selector ? " conv-page-attachment--selector reader-files-grid__tile" : ""}`} data-cover-selector={selector ? true : undefined}>
    <button type="button" className="conv-page-attachment__preview" aria-label={`Open PDF page ${reference.pageNumber}`} onClick={() => openPage?.(reference)} disabled={!openPage}>
      {url ? <img src={url} alt="" draggable={false} /> : failed ? <span className="conv-page-attachment__fallback">PDF</span> : <SkeletonBlock width="100%" height="100%" />}
      {!selector && <span className="conv-page-attachment__number">{reference.pageNumber}</span>}
    </button>
    {selector && <>
      {selector.count > 1 && <PdfPreviewPageControls previousDisabled={selector.index === 0} nextDisabled={selector.index === selector.count - 1} onPrevious={() => selector.step(-1)} onNext={() => selector.step(1)} />}
      <PdfPreviewPageBadge publication title={`PDF page ${reference.pageNumber}`}>{`${selector.index + 1} / ${selector.count}`}</PdfPreviewPageBadge>
    </>}
    {onRemove && <button type="button" className="conv-page-attachment__remove" onClick={onRemove} aria-label={`Remove PDF page ${reference.pageNumber}`}>×</button>}
  </div>;
}
export function QuotePageAttachments({ pages, workId, onRemove, fallbackSources, grouped = false }: { pages?: PageAttachment[]; workId: string; onRemove?: (ref: PageAttachment) => void; fallbackSources?: HostedQuoteSources; grouped?: boolean }) {
  const [index, setIndex] = useState(0);
  if (!pages?.length) return null;
  if (grouped) {
    const selected = Math.min(index, pages.length - 1);
    const ref = pages[selected];
    return <div className="conv-page-attachments conv-page-attachments--grouped"><QuotePageThumbnail reference={ref} workId={workId} fallbackSources={fallbackSources} selector={{ index: selected, count: pages.length, step: delta => setIndex(Math.max(0, Math.min(pages.length - 1, selected + delta))) }} /></div>;
  }
  return <div className="conv-page-attachments">{pages.map(ref => <QuotePageThumbnail key={pageAttachmentKey(ref)} reference={ref} workId={workId} fallbackSources={fallbackSources} onRemove={onRemove ? () => onRemove(ref) : undefined} />)}</div>;
}
