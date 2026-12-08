import { useContext, useEffect, useRef, useState } from "react";
import { usePersonalLibrary, usePdfDocumentStore } from "./PersonalLibraryContext";
import { QuotePageSourceContext } from "./QuotePageSourceContext";
import { renderQuotePage, resolveQuotePage, type QuotePageReference } from "../services/quotePageContext";
import { usePersonalImage } from "../hooks/usePersonalImage";
import type { Quote } from "../types";

export function QuotePageThumbnail({ quote, workId }: { quote: Quote; workId: string }) {
  const { library, snapshot } = usePersonalLibrary();
  const store = usePdfDocumentStore();
  const { current, hosted } = useContext(QuotePageSourceContext);
  const ref: QuotePageReference = { pageNumber: quote.page_number, sourcePdf: quote.source_pdf ?? undefined,
    sourceAssociationId: quote.source_association_id ?? undefined };
  const fallback = ref.sourcePdf ? quote.work?.files?.[ref.sourcePdf] : undefined;
  const request = resolveQuotePage(ref, workId, library, current, hosted ?? (fallback && ref.sourcePdf ? { [ref.sourcePdf]: { url: fallback } } : undefined));
  const source = request?.source;
  const page = request?.page;
  const revision = request?.revision;
  const blob = request?.blob;
  const node = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [image, setImage] = useState<{ source: typeof source; page: number; revision?: string; file: File }>();
  useEffect(() => {
    if (!node.current || !source) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setVisible(true); observer.disconnect(); } }, { rootMargin: "100px" });
    observer.observe(node.current);
    return () => observer.disconnect();
  }, [source]);
  useEffect(() => {
    if (!visible || !source || page === undefined) return;
    const controller = new AbortController();
    void renderQuotePage({ source, page, revision, blob }, library, store, controller.signal, 320).then(result => {
      if (result && !controller.signal.aborted) setImage({ source, page, revision, file: result.image });
    }).catch(() => {});
    return () => controller.abort();
  }, [visible, source, page, revision, blob, library, store]);
  const url = usePersonalImage(image && image.source === source && image.page === page && image.revision === revision ? image.file : undefined);
  // A reference reserves its slot even while the page is unavailable. No chat reflow on raster completion.
  // Subscribe to the library snapshot so revoked source access immediately invalidates a displayed page.
  void snapshot;
  if (!ref.pageNumber || (!ref.sourcePdf && !ref.sourceAssociationId)) return null;
  return <span ref={node} className="conv-msg__page-thumbnail" aria-hidden="true">
    {url && <img src={url} alt="" draggable={false} />}
  </span>;
}
