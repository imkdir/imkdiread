import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

export type PdfPageRasterizer = <T>(
  page: PDFPageProxy,
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  signal: AbortSignal,
  encode: (canvas: HTMLCanvasElement) => T | Promise<T>,
) => Promise<T>;

const RETAINED_LIMIT = 48;
const RASTER_EDGE = 480;
interface Thumbnail { src: string; bytes: number }

async function renderThumbnail(pdf: PDFDocumentProxy, index: number, signal: AbortSignal, rasterizePage: PdfPageRasterizer): Promise<Thumbnail> {
  const page = await pdf.getPage(index);
  signal.throwIfAborted();
  const original = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(340 / original.width, RASTER_EDGE / original.height) });
  return rasterizePage(page, viewport, signal, canvas => {
    const src = canvas.toDataURL("image/jpeg", .83);
    return { src, bytes: src.length * 2 };
  });
}

/** Document-generation-local retention; callers must key the overview by
 * the borrowed document generation. Virtual geometry remains caller-owned. */
export function usePdfOverviewThumbnails(pdf: PDFDocumentProxy, active: boolean,
  { start, end, firstVisible, lastVisible, columns, height, direction, rasterizePage }: {
    start: number; end: number; firstVisible: number; lastVisible: number;
    columns: number; height: number; direction: 1 | -1; rasterizePage: PdfPageRasterizer;
  }) {
  const cache = useRef(new Map<number, Thumbnail>());
  const tail = useRef<Promise<void>>(Promise.resolve());
  const [images, setImages] = useState(new Map<number, Thumbnail>());
  const [failed, setFailed] = useState(new Set<number>());
  useEffect(() => {
    if (!active || height <= 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    const retained = cache.current;
    const current = new Map<number, Thumbnail>();
    for (let i = start; i <= end; i++) {
      const image = retained.get(i);
      if (image) {
        current.set(i, image);
        retained.delete(i); retained.set(i, image);
      }
    }
    queueMicrotask(() => {
      if (signal.aborted) return;
      setImages(new Map(current));
      setFailed(new Set());
    });
    const remember = (index: number, image: Thumbnail) => {
      retained.set(index, image);
      let bytes = [...retained.values()].reduce((sum, entry) => sum + entry.bytes, 0);
      while (retained.size > RETAINED_LIMIT || bytes > 16 * 1024 * 1024) {
        const oldest = retained.keys().next().value;
        if (oldest === undefined) break;
        bytes -= retained.get(oldest)!.bytes;
        retained.delete(oldest);
      }
    };
    // Visible pages first, then the row ahead of travel, then the row behind.
    // Direction is an effect dependency, so reversing inside the same virtual
    // window also cancels and reorders outstanding work.
    const indices = Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => start + i);
    const visibleStart = firstVisible * columns + 1;
    const visibleEnd = Math.min(pdf.numPages, lastVisible * columns);
    const priority = (index: number) => {
      if (index >= visibleStart && index <= visibleEnd) return 0;
      return (direction === 1 ? index > visibleEnd : index < visibleStart) ? 1 : 2;
    };
    indices.sort((a, b) => priority(a) - priority(b) || direction * (a - b));
    tail.current = tail.current.catch(() => {}).then(async () => {
      for (const index of indices) {
        if (signal.aborted) return;
        if (current.has(index)) continue;
        try {
          const image = retained.get(index) ?? await renderThumbnail(pdf, index, signal, rasterizePage);
          if (signal.aborted) return;
          remember(index, image);
          current.set(index, image);
          setImages(new Map(current));
        } catch {
          if (signal.aborted) return;
          setFailed(old => new Set([...old, index]));
        }
      }
    });
    return () => controller.abort();
  }, [active, pdf, start, end, firstVisible, lastVisible, columns, height, direction, rasterizePage]);
  return { images, failed };
}
