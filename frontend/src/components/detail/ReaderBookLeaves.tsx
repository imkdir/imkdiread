import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { PdfCover } from "../PdfCover";
import { rightBookPage } from "../../ui/pdf/bookLeafPlacement";
import { useBookLeafCurl } from "../../ui/pdf/useBookLeafCurl";
import type { BookLeaf } from "../../services/bookLeaves";
import { AppIcon } from "../../ui/icon";
import "./ReaderBookLeaves.css";

export interface BookLeafContent {
  title: string;
  authors: readonly string[];
  introduction?: string | null;
  cover?: string | null;
  fallbackCover?: string | null;
}
interface Placement { page: number; x: number; y: number; width: number; height: number }

/** Rasterize the small paper's displayed content for the cylindrical fold.
 * Keep the live note editable when flat; rasterization never exports the note. */
function leafTexture(leaf: HTMLElement) {
  const rect = leaf.getBoundingClientRect(), ratio = Math.min(2, 1200 / Math.max(rect.width, rect.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.width * ratio)); canvas.height = Math.max(1, Math.round(rect.height * ratio));
  const ctx = canvas.getContext("2d")!;
  ctx.scale(ratio, ratio);
  const style = getComputedStyle(leaf);
  ctx.fillStyle = style.backgroundColor; ctx.fillRect(0, 0, rect.width, rect.height);
  const cover = leaf.querySelector("img");
  if (cover?.complete && cover.naturalWidth) {
    const box = cover.getBoundingClientRect();
    try { ctx.drawImage(cover, box.left - rect.left, box.top - rect.top, box.width, box.height); } catch { /* An unavailable cover does not block turning. */ }
  }
  // Draw text at the actual DOM line boundaries (including wrapped words).
  // Reading ranges rather than rewrapping with guessed widths preserves the
  // same layout at either side of the spine.
  for (const element of leaf.querySelectorAll<HTMLElement>("[data-leaf-text]")) {
    const computed = getComputedStyle(element);
    ctx.font = `${computed.fontStyle} ${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
    ctx.fillStyle = computed.color; ctx.textBaseline = "top";
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const bounds = element.getBoundingClientRect();
    ctx.save(); ctx.beginPath(); ctx.rect(bounds.left - rect.left, bounds.top - rect.top, bounds.width, bounds.height); ctx.clip();
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.textContent ?? "";
      // Group contiguous characters on the same line, including surrogate pairs.
      let start = 0, run = "", left = 0, top = 0;
      const flush = () => { if (run) ctx.fillText(run, left - rect.left, top - rect.top); run = ""; };
      for (const char of text) {
        range.setStart(node, start); start += char.length; range.setEnd(node, start);
        const box = range.getBoundingClientRect();
        if (box.top > bounds.bottom || box.top > rect.bottom) break;
        if (box.bottom < bounds.top) continue;
        if (run && Math.abs(box.top - top) > 1) flush();
        if (!run) { left = box.left; top = box.top; }
        run += char;
      }
      flush();
    }
    ctx.restore();
  }
  return canvas;
}

function PaperLeaf({ leaf, content, placement, offset, active, stage, onRaise, onUpdate, arrival }: {
  leaf: BookLeaf; content: BookLeafContent; placement: Placement; offset: number; active: boolean; stage: HTMLElement;
  onRaise: () => void; onUpdate: (patch: Partial<Pick<BookLeaf, "note" | "side">>) => boolean; arrival?: DOMRect;
}) {
  const ref = useRef<HTMLElement>(null), edge = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState(leaf.note);
  const [saveFailed, setSaveFailed] = useState(false);
  const flip = useCallback(() => { onUpdate({ side: leaf.side === "right" ? "left" : "right" }); }, [leaf.side, onUpdate]);
  const turn = useBookLeafCurl({ leafRef: ref, edgeRef: edge, stage, side: leaf.side, texture: leafTexture, onTurn: flip, onBegin: onRaise });
  useLayoutEffect(() => { if (editing) input.current?.focus({ preventScroll: true }); }, [editing]);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!arrival || !node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const target = node.getBoundingClientRect();
    if (!target.width || !target.height) return;
    const animation = node.animate([
      { transform: `translate(${arrival.left - target.left}px, ${arrival.top - target.top}px) scale(${arrival.width / target.width}, ${arrival.height / target.height})`, opacity: .65 },
      { transform: "none", opacity: 1 },
    ], { duration: 300, easing: "cubic-bezier(.2,.7,.2,1)" });
    return () => animation.cancel();
  }, [arrival]);
  const save = (text: string) => {
    const ok = onUpdate({ note: text });
    setSaveFailed(!ok); return ok;
  };
  const endEditing = () => { if (!saveFailed || save(draft)) setEditing(false); };
  const startEditing = () => { onRaise(); setDraft(leaf.note); setSaveFailed(false); setEditing(true); };
  const { x, y, width, height } = placement;
  return <article ref={ref} className="plato-book-leaf" data-side={leaf.side} data-active={active || undefined} data-editing={editing || undefined}
    style={{ left: leaf.side === "right" ? x : x - width, top: y + offset, width, height, zIndex: active ? 2 : 1 }}
    aria-label={`Book bookmark on PDF page ${leaf.page}`} onPointerDown={onRaise}>
    <div className="plato-book-leaf__content">
      <PdfCover source={content.cover ?? undefined} fallback={content.fallbackCover ?? undefined} className="plato-book-leaf__cover" />
      <h2 data-leaf-text>{content.title}</h2>
      <p className="plato-book-leaf__authors" data-leaf-text>{content.authors.join(", ")}</p>
      {editing ? <textarea ref={input} className="plato-book-leaf__note" aria-label="Bookmark note" maxLength={64000} value={draft} onChange={event => { setDraft(event.target.value); save(event.target.value); }}
        onBlur={endEditing} onKeyDown={event => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); endEditing(); }
        }} /> : <button type="button" className="plato-book-leaf__note" onClick={startEditing} aria-label="Edit bookmark note" data-leaf-text>{leaf.note || "Write a note…"}</button>}
      {saveFailed && <span className="plato-book-leaf__issue" role="alert">Note not saved. Edit to retry.</span>}
    </div>
    <div ref={edge} className="plato-book-leaf__edge" aria-hidden="true" hidden={editing} />
    {!editing && <button className="plato-book-leaf__turn" type="button" aria-label="Turn bookmark leaf" onClick={turn}><AppIcon name="chevron-backward" size={14} /></button>}
  </article>;
}

export function ReaderBookLeaves({ stageRef, containerRef, page, pageOne, leaves, content, onUpdate, arrival }: {
  stageRef: RefObject<HTMLDivElement | null>; containerRef: RefObject<HTMLDivElement | null>;
  page: number; pageOne?: number | null; leaves: readonly BookLeaf[]; content: BookLeafContent;
  onUpdate: (id: string, patch: Partial<Pick<BookLeaf, "note" | "side">>) => boolean;
  arrival?: { id: string; rect: DOMRect };
}) {
  const [placement, setPlacement] = useState<Placement>();
  const [raised, setRaised] = useState<string>();
  const [stage, setStage] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const stage = stageRef.current, container = containerRef.current;
    if (!stage || !container) return;
    setStage(stage);
    let frame = 0, followUntil = 0;
    const measure = (time: number) => {
      frame = 0;
      const right = rightBookPage(container, page, pageOne), bounds = stage.getBoundingClientRect();
      let next: Placement | undefined;
      if (right && right.rect.right > bounds.left && right.rect.left < bounds.right && right.rect.bottom > bounds.top && right.rect.top < bounds.bottom) {
        const { rect } = right;
        const width = Math.min(290, rect.width * .68), height = Math.min(420, rect.height * .76);
        next = { page: right.page, x: rect.left - bounds.left, y: rect.top - bounds.top + (rect.height - height) / 2, width, height };
      }
      setPlacement(old => old && next && old.page === next.page && Math.abs(old.x - next.x) < .25 && Math.abs(old.y - next.y) < .25 && Math.abs(old.width - next.width) < .25 && Math.abs(old.height - next.height) < .25 ? old : next);
      if (time < followUntil) frame = requestAnimationFrame(measure);
    };
    const queue = () => { followUntil = performance.now() + 450; if (!frame) frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(queue); resize.observe(stage); resize.observe(container);
    const viewer = container.querySelector(".pdfViewer"); if (viewer) resize.observe(viewer);
    const mutation = new MutationObserver(queue);
    if (viewer) mutation.observe(viewer, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "data-loaded"] });
    container.addEventListener("scroll", queue, { passive: true }); queue();
    return () => { cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect(); container.removeEventListener("scroll", queue); };
  }, [stageRef, containerRef, page, pageOne]);
  if (!stage || !placement) return null;
  const visible = leaves.filter(leaf => leaf.page === placement.page);
  const activeId = visible.some(leaf => leaf.id === raised) ? raised : visible.at(-1)?.id;
  return <div className="plato-book-leaves">
    {visible.map((leaf, i) => <PaperLeaf key={leaf.id} leaf={leaf} content={content} placement={placement}
      offset={Math.min(i * 12, Math.max(0, (stage.clientHeight - placement.height) / 2 - 8))} active={leaf.id === activeId} stage={stage}
      onRaise={() => setRaised(leaf.id)} onUpdate={patch => onUpdate(leaf.id, patch)} arrival={arrival?.id === leaf.id ? arrival.rect : undefined} />)}
  </div>;
}
