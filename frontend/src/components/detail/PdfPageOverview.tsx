import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { AppIcon } from "../AppIcon";
import { AnnotationMode, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

const TILE_WIDTH = 170;
const GAP = 12;
const INSET = 12;
const RETAINED_LIMIT = 48;
const RASTER_EDGE = 480;

interface Thumbnail { src: string; bytes: number }
type ScrollDirection = 1 | -1;
interface Geometry { columns: number; width: number; stride: number; height: number; top: number; direction: ScrollDirection }
const initialGeometry: Geometry = { columns: 1, width: TILE_WIDTH, stride: 274, height: 0, top: 0, direction: 1 };

function scrollDirection(previous: Geometry, top: number): ScrollDirection {
  return top > previous.top ? 1 : top < previous.top ? -1 : previous.direction;
}

async function renderThumbnail(pdf: PDFDocumentProxy, index: number, signal: AbortSignal): Promise<Thumbnail> {
  const page = await pdf.getPage(index);
  signal.throwIfAborted();
  const original = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(340 / original.width, RASTER_EDGE / original.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  try {
    const task = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
    const cancel = () => task.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try { await task.promise; } finally { signal.removeEventListener("abort", cancel); }
    signal.throwIfAborted();
    const src = canvas.toDataURL("image/jpeg", .83);
    return { src, bytes: src.length * 2 };
  } finally {
    // This page belongs to the live Reader. Do not clean up its shared resources.
    canvas.width = canvas.height = 0;
  }
}

/** Fixed-height virtual rows; PDF page aspect ratios are preserved within each tile.
 * One cancellable raster job at a time, with a bounded document-local cache. */
export function PdfPageOverview({ pdf, active, page, pageOne, onSetPageOne, onSelect }: {
  pdf: PDFDocumentProxy; active: boolean; page: number; pageOne?: number | null; onSetPageOne?: (page: number | null) => Promise<void>; onSelect: (index: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const saving = useRef(false);
  const [savingPageOne, setSavingPageOne] = useState(false);
  const [pendingPageOne, setPendingPageOne] = useState<number | null | undefined>(undefined);
  const displayedPageOne = pendingPageOne === undefined ? pageOne : pendingPageOne;
  const [pageOneError, setPageOneError] = useState("");
  async function togglePageOne(index: number) {
    if (!onSetPageOne || saving.current) return;
    saving.current = true; setSavingPageOne(true); setPageOneError("");
    const next = index === pageOne ? null : index;
    setPendingPageOne(next);
    try { await onSetPageOne(next); }
    catch (error) { setPageOneError(error instanceof Error ? error.message : "Couldn’t update Page One."); }
    finally { setPendingPageOne(undefined); saving.current = false; setSavingPageOne(false); }
  }
  const [geometry, setGeometry] = useState(initialGeometry);
  const cache = useRef(new Map<number, Thumbnail>());
  const tail = useRef<Promise<void>>(Promise.resolve());
  const [images, setImages] = useState(new Map<number, Thumbnail>());
  const [failed, setFailed] = useState(new Set<number>());
  const pageRef = useRef(page);
  pageRef.current = page;
  const pendingPosition = useRef<{ index: number; center: boolean; columns: number; stride: number } | null>(null);
  const pendingFocus = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!active || !el) return;
    let first = true;
    let previous: Pick<Geometry, "columns" | "stride"> | undefined;
    const measure = (fromScroll = false) => {
      const available = Math.max(1, el.clientWidth - INSET * 2);
      const columns = Math.max(1, Math.floor((available + GAP) / (TILE_WIDTH + GAP)));
      const width = Math.min(TILE_WIDTH, (available - GAP * (columns - 1)) / columns);
      const stride = Math.round(width * 1.42) + 34;
      if (first || previous && (previous.columns !== columns || previous.stride !== stride)) {
        const anchor = first ? pageRef.current : Math.floor(Math.max(0, el.scrollTop - INSET) / previous!.stride) * previous!.columns + 1;
        pendingPosition.current = { index: anchor, center: first, columns, stride };
      }
      const initial = first;
      first = false;
      const next = { columns, width, stride, height: el.clientHeight, top: el.scrollTop };
      // Repositioning on open or resize is not a change of reading direction.
      setGeometry(old => {
        const direction = initial ? 1 : fromScroll && old.columns === columns && old.stride === stride
          ? scrollDirection(old, next.top) : old.direction;
        const measured: Geometry = { ...next, direction };
        return Object.keys(measured).every(key => old[key as keyof Geometry] === measured[key as keyof Geometry]) ? old : measured;
      });
      previous = next;
    };
    // The initial geometry changes the spacer's height. Reposition after it commits.
    measure();
    const observer = new ResizeObserver(() => measure());
    const onScroll = () => measure(true);
    observer.observe(el);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect(); el.removeEventListener("scroll", onScroll);
      pendingPosition.current = null;
      pendingFocus.current = null;
    };
  }, [active]);

  useLayoutEffect(() => {
    if (!active || !scroller.current || geometry.height <= 0) return;
    const el = scroller.current;
    const position = pendingPosition.current;
    if (!position || position.columns !== geometry.columns || position.stride !== geometry.stride) return;
    pendingPosition.current = null;
    const target = INSET + Math.floor((position.index - 1) / geometry.columns) * geometry.stride;
    el.scrollTop = Math.max(0, target - (position.center ? (el.clientHeight - geometry.stride) / 2 : 0));
    const top = el.scrollTop;
    setGeometry(old => old.top === top ? old : { ...old, top });
    if (position.center) el.focus({ preventScroll: true });
  }, [active, geometry]);

  useLayoutEffect(() => {
    const index = pendingFocus.current;
    if (!active || index === null) return;
    const button = scroller.current?.querySelector<HTMLElement>(`[data-page-index="${index}"]`);
    if (button) {
      pendingFocus.current = null;
      button.focus({ preventScroll: true });
    }
  }, [active, geometry]);

  const rows = Math.ceil(pdf.numPages / geometry.columns);
  const firstVisible = Math.max(0, Math.floor((geometry.top - INSET) / geometry.stride));
  const lastVisible = Math.min(rows, Math.ceil((geometry.top + geometry.height) / geometry.stride));
  const start = Math.max(0, firstVisible - 1) * geometry.columns + 1;
  const end = Math.min(pdf.numPages, (lastVisible + 1) * geometry.columns);

  useEffect(() => {
    if (!active || geometry.height <= 0) return;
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
    setImages(new Map(current));
    setFailed(new Set());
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
    const visibleStart = firstVisible * geometry.columns + 1;
    const visibleEnd = Math.min(pdf.numPages, lastVisible * geometry.columns);
    const direction = geometry.direction;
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
          const image = retained.get(index) ?? await renderThumbnail(pdf, index, signal);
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
  }, [active, pdf, start, end, firstVisible, lastVisible, geometry.columns, geometry.height, geometry.direction]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Virtualization must not prevent keyboard traversal to offscreen pages.
    if (!(event.target instanceof HTMLElement)) return;
    const index = Number(event.target.dataset.pageIndex) || pageRef.current;
    if (event.target === scroller.current && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault(); onSelect(index); return;
    }
    const delta = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -geometry.columns, ArrowDown: geometry.columns } as Record<string, number | undefined>)[event.key];
    if (delta === undefined && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const target = event.key === "Home" ? 1 : event.key === "End" ? pdf.numPages : Math.max(1, Math.min(pdf.numPages, index + delta!));
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = Math.max(0, INSET + Math.floor((target - 1) / geometry.columns) * geometry.stride - (el.clientHeight - geometry.stride) / 2);
    const top = el.scrollTop;
    setGeometry(old => ({ ...old, top, direction: scrollDirection(old, top) }));
    const button = el.querySelector<HTMLElement>(`[data-page-index="${target}"]`);
    if (button) button.focus({ preventScroll: true });
    else pendingFocus.current = target;
  }

  if (!active) return null;
  return <><div ref={scroller} className="pdfjs-viewer__overview" aria-label="PDF page overview" tabIndex={0} onKeyDown={onKeyDown}>
    <div className="pdfjs-viewer__overview-spacer" style={{ height: rows * geometry.stride + INSET * 2 }}>
      {geometry.height > 0 && <div className="pdfjs-viewer__overview-grid" style={{
        top: INSET + Math.floor((start - 1) / geometry.columns) * geometry.stride,
        gridTemplateColumns: `repeat(${geometry.columns}, ${geometry.width}px)`,
        gridAutoRows: `${geometry.stride}px`,
      }}>
        {Array.from({ length: Math.max(0, end - start + 1) }, (_, offset) => {
          const index = start + offset;
          const image = images.get(index);
          return <div key={index} className="pdfjs-viewer__overview-tile"><button type="button" className="pdfjs-viewer__overview-page" data-page-index={index}
            aria-label={`Open page ${index}`} aria-current={index === page ? "page" : undefined} onClick={() => onSelect(index)}>
            <span className="pdfjs-viewer__overview-thumbnail">
              {image ? <img src={image.src} alt="" draggable={false} /> : <span className="pdfjs-viewer__overview-placeholder" aria-hidden="true">{failed.has(index) ? "–" : ""}</span>}
            </span>
            <span className="pdfjs-viewer__overview-page-label">{index}</span>
          </button>
          {onSetPageOne && <button type="button" className="pdfjs-viewer__overview-page-one" aria-pressed={displayedPageOne === index}
            title={displayedPageOne === index ? "Remove as page one" : "Set as page one"} aria-label={displayedPageOne === index ? "Remove as page one" : "Set as page one"}
            disabled={savingPageOne} onClick={() => void togglePageOne(index)}><AppIcon name={displayedPageOne === index ? "bookmark-star" : "bookmark-star-outline"} /></button>}
          </div>;
        })}
      </div>}
    </div>
  </div>
    {pageOneError && <div className="pdfjs-viewer__overview-error" role="alert">{pageOneError}<button type="button" onClick={() => setPageOneError("")}>Dismiss</button></div>}
  </>;
}
