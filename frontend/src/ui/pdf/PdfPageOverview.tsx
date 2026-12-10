import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { AppIcon } from "../icon";
import { PanelButton, PanelIssue } from "../panel";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { usePdfOverviewThumbnails, type PdfPageRasterizer } from "./usePdfOverviewThumbnails";

const TILE_WIDTH = 170;
const GAP = 12;
const INSET = 12;
type ScrollDirection = 1 | -1;
interface Geometry { columns: number; width: number; stride: number; height: number; top: number; direction: ScrollDirection }
const initialGeometry: Geometry = { columns: 1, width: TILE_WIDTH, stride: 274, height: 0, top: 0, direction: 1 };

function scrollDirection(previous: Geometry, top: number): ScrollDirection {
  return top > previous.top ? 1 : top < previous.top ? -1 : previous.direction;
}

/** Fixed-height virtual rows; PDF page aspect ratios are preserved within each tile.
 * One cancellable raster job at a time, with a bounded document-local cache. */
export function PdfPageOverview({ pdf, active, page, pageOne, onSetPageOne, onSelect, rasterizePage }: {
  pdf: PDFDocumentProxy; active: boolean; page: number; pageOne?: number | null; onSetPageOne?: (page: number | null) => Promise<void>; onSelect: (index: number) => void; rasterizePage: PdfPageRasterizer;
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

  const { images, failed } = usePdfOverviewThumbnails(pdf, active, {
    start, end, firstVisible, lastVisible, columns: geometry.columns,
    height: geometry.height, direction: geometry.direction, rasterizePage,
  });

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
    {pageOneError && <div className="pdfjs-viewer__overview-error"><PanelIssue message={pageOneError} action={<PanelButton variant="text" size="sm" onClick={() => setPageOneError("")}>Dismiss</PanelButton>} /></div>}
  </>;
}
