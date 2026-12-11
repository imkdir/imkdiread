import { useCallback, useLayoutEffect, useRef, useState, type RefObject, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { PdfCover } from "../PdfCover";
import { rightBookPage } from "../../ui/pdf/bookLeafPlacement";
import { registerBookLeafCurlScene, releaseBookLeafScene, type BookLeafCurlScene, type BookLeafFaces, type BookLeafSide } from "../../ui/pdf/bookLeafCurlScene";
import { useBookLeafCurl } from "../../ui/pdf/useBookLeafCurl";
import { bookLeafPaperBackground, paintBookLeafPaper } from "../../ui/pdf/bookLeafPaper";
import type { BookLeaf } from "../../services/bookLeaves";
import { PublicationBibliography, PublicationContributors, type SecondaryContributorRole } from "../../ui/publication";
import { formatTagLabel } from "../../utils/tags";
import { prepareProfileImage } from "../../utils/imageProcessing";
import "./ReaderBookLeaves.css";

export interface BookLeafContent {
  title: string;
  authors: readonly string[];
  tags?: readonly string[];
  translators?: readonly string[];
  editors?: readonly string[];
  onSearch?: (query: string) => void;
  introduction?: string | null;
  cover?: string | null;
  fallbackCover?: string | null;
}

/** Rasterize the small paper's displayed content for the cylindrical fold.
 * Keep the live note editable when flat; rasterization never exports the note. */
function leafTexture(leaf: HTMLElement, paperOpacity = 1) {
  leaf.dataset.captureFront = "true";
  try { return captureFront(leaf, paperOpacity); } finally { delete leaf.dataset.captureFront; }
}
function captureFront(leaf: HTMLElement, paperOpacity: number) {
  const rect = leaf.getBoundingClientRect(), ratio = Math.min(2, 1200 / Math.max(rect.width, rect.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.width * ratio)); canvas.height = Math.max(1, Math.round(rect.height * ratio));
  const ctx = canvas.getContext("2d")!;
  ctx.scale(ratio, ratio);
  const style = getComputedStyle(leaf);
  ctx.globalAlpha = paperOpacity;
  paintBookLeafPaper(ctx, rect.width, rect.height, style.getPropertyValue("--book-leaf-paper").trim());
  ctx.globalAlpha = 1;
  const cover = leaf.querySelector("img");
  if (cover?.complete && cover.naturalWidth) {
    const box = cover.getBoundingClientRect();
    try {
      const scale = Math.max(box.width / cover.naturalWidth, box.height / cover.naturalHeight);
      ctx.drawImage(cover, (cover.naturalWidth - box.width / scale) / 2, 0, box.width / scale, box.height / scale, box.left - rect.left, box.top - rect.top, box.width, box.height);
    } catch { /* An unavailable cover does not block turning. */ }
  }
  // Draw text at the actual DOM line boundaries (including wrapped words).
  // Reading ranges rather than rewrapping with guessed widths preserves the
  // same layout at either side of the spine.
  for (const element of leaf.querySelectorAll<HTMLElement>("[data-leaf-text], .detail-action-metadata")) {
    const computed = getComputedStyle(element);
    ctx.font = `${computed.fontStyle} ${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
    ctx.fillStyle = computed.color; ctx.textBaseline = "top";
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const bounds = element.getBoundingClientRect();
    const visible = leaf.getBoundingClientRect();
    if (bounds.bottom < visible.top || bounds.top > visible.bottom) continue;
    ctx.save(); ctx.beginPath(); ctx.rect(Math.max(0, bounds.left - rect.left), Math.max(0, bounds.top - rect.top), Math.min(bounds.width, rect.width), Math.min(bounds.bottom, rect.bottom) - Math.max(bounds.top, rect.top)); ctx.clip();
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.textContent ?? "";
      const runStyle = node.parentElement ? getComputedStyle(node.parentElement) : computed;
      ctx.font = `${runStyle.fontStyle} ${runStyle.fontWeight} ${runStyle.fontSize} ${runStyle.fontFamily}`;
      ctx.fillStyle = runStyle.color;
      // Group contiguous characters on the same line, including surrogate pairs.
      let start = 0, run = "", left = 0, top = 0;
      const flush = () => { if (run) ctx.fillText(run, left - rect.left, top - rect.top); run = ""; };
      for (const char of text) {
        range.setStart(node, start); start += char.length; range.setEnd(node, start);
        const box = range.getBoundingClientRect();
        if (box.top > bounds.bottom || box.top > rect.bottom) break;
        if (box.bottom < bounds.top) continue;
        if (element.matches(".plato-book-leaf__note") && node === element.firstChild && start === char.length && /\S/u.test(char)) {
          const drop = getComputedStyle(element, "::first-letter");
          ctx.save(); ctx.font = `${drop.fontStyle} ${drop.fontWeight} ${drop.fontSize} ${drop.fontFamily}`; ctx.fillStyle = drop.color;
          ctx.fillText(char, box.left - rect.left, box.top - rect.top); ctx.restore(); continue;
        }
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

/** Capture just the two visible sheets of each side. Left-facing paper has
 * mirrored ink through its linen, exactly as in the live presentation. */
function captureStackFaces(group: HTMLElement | undefined, pageWidth: number): BookLeafFaces {
  const faces: BookLeafFaces = {};
  if (!group || pageWidth <= 0) return faces;
  for (const side of ["left", "right"] as const) {
    const sheets = Array.from(group.querySelectorAll<HTMLElement>(`.plato-book-leaf[data-side="${side}"]:not([hidden])`))
      .sort((a, b) => Number(b.dataset.depth) - Number(a.dataset.depth));
    if (!sheets.length) continue;
    const top = sheets.at(-1)!;
    const rect = top.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const ratio = Math.min(2, 1200 / Math.max(rect.width, rect.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    const ctx = canvas.getContext("2d")!;
    for (const [index, sheet] of sheets.entries()) {
      const opacity = index === 0 ? 1 : .92;
      const ink = leafTexture(sheet, side === "left" ? 0 : opacity);
      if (side === "left") {
        ctx.save(); ctx.globalAlpha = opacity;
        paintBookLeafPaper(ctx, canvas.width, canvas.height, getComputedStyle(sheet).getPropertyValue("--book-leaf-paper").trim(), ratio);
        ctx.restore();
        ctx.save(); ctx.globalAlpha = .16; ctx.translate(canvas.width, 0); ctx.scale(-1, 1);
        ctx.drawImage(ink, 0, 0, canvas.width, canvas.height); ctx.restore();
      } else ctx.drawImage(ink, 0, 0, canvas.width, canvas.height);
      ink.width = ink.height = 0;
    }
    // Use layout width rather than the visual transform on the live host.
    faces[side] = { canvas, widthFraction: Math.min(1, top.offsetWidth / pageWidth) };
  }
  return faces;
}

// A bookmark is between the pages, not permanently glued to one face of
// the spread. Entering from the next spread reveals its reverse on the left;
// entering from the previous spread reveals its front on the right. Page 1
// in the right-only layout has no left PDF page to reveal.
function entrySide(source: number, target: number): BookLeafSide {
  return target < source && target !== 1 ? "left" : "right";
}

type SpreadPresentation = {
  page: number;
  entered?: BookLeafSide;
  folded: ReadonlyMap<string, BookLeafSide>;
};

type SceneRequest = {
  source: number; target: number; width: number; height: number; signal: AbortSignal;
  resolve: (scene: BookLeafCurlScene) => void; reject: (reason: unknown) => void;
};

function PaperLeaf({ leaf, content, depth, showThrough, stage, preview, onRaise, onUpdate, onRemove, arrival, onArrivalSettled }: {
  leaf: BookLeaf; content: BookLeafContent; depth: number; showThrough: boolean; stage: HTMLElement; preview: boolean;
  onRaise: () => void; onUpdate: (patch: Partial<Pick<BookLeaf, "note" | "side" | "cover">>) => boolean; onRemove: () => boolean; arrival?: DOMRect; onArrivalSettled: (id: string) => void;
}) {
  const ref = useRef<HTMLElement>(null), edge = useRef<HTMLDivElement>(null), input = useRef<HTMLParagraphElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const [role, setRole] = useState<SecondaryContributorRole>("translators");
  const tear = useRef<{ pointer: number; handle: HTMLButtonElement; x: number; y: number; amount: number } | undefined>(undefined);
  const alive = useRef(true);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; if (tear.current) delete stage.dataset.bookLeafCurling; }; }, [stage]);
  const flip = useCallback(() => { onUpdate({ side: leaf.side === "right" ? "left" : "right" }); }, [leaf.side, onUpdate]);
  const turn = useBookLeafCurl({ leafRef: ref, edgeRef: edge, stage: preview ? null : stage, side: leaf.side, texture: leafTexture, onTurn: flip, onBegin: onRaise });
  // React never rewrites native editor contents while the user owns the caret.
  useLayoutEffect(() => { if (!editing && input.current && input.current.textContent !== leaf.note) input.current.textContent = leaf.note; }, [leaf.note, editing]);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!arrival || !node) return;
    let frame = 0, disposed = false;
    // The handle respawns only after both the paper and the moving book have
    // arrived. WAAPI completion, not a timer guessed from a CSS duration.
    const settled = () => {
      if (disposed) return;
      const moving = [...stage.querySelectorAll(".pdfViewer, .pdfViewer > .spread")].some(element =>
        element.getAnimations().some(animation => animation.pending || animation.playState === "running"));
      if (moving) frame = requestAnimationFrame(settled);
      else onArrivalSettled(leaf.id);
    };
    const target = node.getBoundingClientRect();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !target.width || !target.height || !node.offsetWidth || !node.offsetHeight) {
      frame = requestAnimationFrame(settled);
      return () => { disposed = true; cancelAnimationFrame(frame); };
    }
    const sx = target.width / node.offsetWidth, sy = target.height / node.offsetHeight;
    const dx = (arrival.left - target.left - (leaf.side === "left" ? target.width - arrival.width : 0)) / sx;
    const dy = (arrival.top - target.top) / sy;
    const animation = node.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${arrival.width / target.width}, ${arrival.height / target.height})` },
      { transform: "none" },
    ], { duration: 360, easing: "cubic-bezier(.2,.7,.2,1)", fill: "both" });
    animation.currentTime = 0;
    animation.onfinish = () => { frame = requestAnimationFrame(settled); };
    animation.oncancel = () => { if (!disposed) frame = requestAnimationFrame(settled); };
    return () => { disposed = true; cancelAnimationFrame(frame); animation.cancel(); };
  }, [arrival, leaf.id, leaf.side, stage, onArrivalSettled]);
  const save = () => {
    const text = input.current?.innerText ?? "";
    const ok = text.length <= 64000 && onUpdate({ note: text });
    setSaveFailed(!ok); return ok;
  };
  const endEditing = () => { if (save()) setEditing(false); };
  const changeCover = async (file?: File) => {
    if (!file) return;
    try {
      let image = await prepareProfileImage(file, 360);
      if (image.size > 70000) image = await prepareProfileImage(file, 240);
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(image);
      });
      if (alive.current) setCoverFailed(data.length > 96000 || !onUpdate({ cover: data }));
    } catch { if (alive.current) setCoverFailed(true); }
  };
  const resetTear = (snap = true) => {
    const current = tear.current;
    if (!current) return;
    tear.current = undefined; delete stage.dataset.bookLeafCurling;
    if (current.handle.hasPointerCapture(current.pointer)) current.handle.releasePointerCapture(current.pointer);
    const node = ref.current;
    // A successfully removed leaf keeps its last dragged pose until unmount.
    if (!node || !snap) return;
    const pose = node.style.transform;
    node.style.removeProperty("transform");
    if (pose && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.animate([{ transform: pose }, { transform: "none" }], { duration: 150, easing: "cubic-bezier(.2,.75,.3,1)" });
    }
  };
  useLayoutEffect(() => {
    if (preview) return;
    const cancel = (event: KeyboardEvent) => { if (tear.current && event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); resetTear(); } };
    const blur = () => resetTear();
    window.addEventListener("keydown", cancel, true); window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", cancel, true); window.removeEventListener("blur", blur); };
  });
  const tearDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !event.isPrimary || stage.dataset.bookLeafTransfer || stage.dataset.bookLeafCurling || stage.dataset.pdfPageCurling || editing || ref.current?.getAnimations().some(a => a.playState === "running")) return;
    event.preventDefault(); event.stopPropagation(); onRaise();
    tear.current = { pointer: event.pointerId, handle: event.currentTarget, x: event.clientX, y: event.clientY, amount: 0 };
    stage.dataset.bookLeafCurling = "true"; event.currentTarget.setPointerCapture(event.pointerId);
  };
  const tearMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = tear.current; if (!current || current.pointer !== event.pointerId || !ref.current) return;
    event.preventDefault(); event.stopPropagation();
    const dx = event.clientX - current.x, dy = event.clientY - current.y;
    const outward = leaf.side === "right" ? dx : -dx;
    current.amount = Math.max(0, outward, dy);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // A little drag resistance, without simulating damage to the paper.
      const resistance = .94;
      ref.current.style.transform = `translate(${dx * resistance}px, ${dy * resistance}px)`;
    }
  };
  const tearUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = tear.current; if (!current || current.pointer !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    tearMove(event);
    const remove = current.amount >= 85;
    if (remove && onRemove()) resetTear(false);
    else resetTear();
  };
  return <article ref={ref} className="plato-book-leaf" data-side={leaf.side} data-depth={depth} data-active={depth === 0 || undefined} data-editing={editing || undefined}
    data-show-through={showThrough || undefined} inert={preview || depth !== 0 || Boolean(arrival)} hidden={depth > 1}
    style={{ backgroundImage: bookLeafPaperBackground(), zIndex: depth === 0 ? 2 : 1 }}
    aria-label={`Book bookmark on PDF page ${leaf.page}`} onPointerDown={onRaise}>
    <div className="plato-book-leaf__content detail-action-scroll" inert={leaf.side === "left"}>
      <button type="button" className="detail-action-cover-stack plato-book-leaf__cover-button" aria-label="Change bookmark cover" onClick={() => picker.current?.click()}>
        <div className="detail-action-cover-media elastic-media__content">
          {leaf.cover ? <img src={leaf.cover} alt="" className="detail-action-cover" /> : <PdfCover source={content.cover ?? undefined} fallback={content.fallbackCover ?? undefined} className="detail-action-cover" eager />}
        </div>
      </button>
      <input ref={picker} type="file" accept="image/*" hidden onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void changeCover(file); }} />
      <PublicationBibliography authors={content.authors} tags={(content.tags ?? []).map(tag => ({ id: tag, label: formatTagLabel(tag) }))}
        onAuthorSelect={content.onSearch ?? (() => {})} onTagSelect={content.onSearch ?? (() => {})} />
      <p ref={input} className="reader-prose detail-action-introduction plato-book-leaf__note" aria-label="Bookmark note" role="textbox" aria-multiline="true"
        contentEditable="plaintext-only" suppressContentEditableWarning data-leaf-text tabIndex={leaf.side === "right" ? 0 : -1}
        onFocus={() => { onRaise(); setEditing(true); }} onInput={event => { if (!(event.nativeEvent as InputEvent).isComposing) save(); }}
        onCompositionEnd={save} onBlur={endEditing} onKeyDown={event => {
          event.stopPropagation();
          if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); if (save()) input.current?.blur(); }
        }} />
      <PublicationContributors translators={content.translators ?? []} editors={content.editors ?? []} role={role} onRoleChange={setRole} onSelect={content.onSearch ?? (() => {})} />
    </div>
    {(saveFailed || coverFailed) && <span className="plato-book-leaf__issue" role="alert">{saveFailed ? "Note not saved." : "Cover not saved."}</span>}
    <div ref={edge} className="plato-book-leaf__edge" role="button" aria-label="Turn bookmark leaf" tabIndex={editing ? -1 : 0} hidden={editing}
      onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); turn(); } }} />
    <button className="plato-book-leaf__tear" type="button" aria-label="Tear off bookmark" onPointerDown={tearDown} onPointerMove={tearMove} onPointerUp={tearUp}
      onPointerCancel={() => resetTear()} onLostPointerCapture={() => resetTear()} onKeyDown={event => { if ((event.key === "Enter" || event.key === " ") && !editing && !stage.dataset.bookLeafTransfer && !stage.dataset.bookLeafCurling && !stage.dataset.pdfPageCurling) { event.preventDefault(); event.stopPropagation(); onRemove(); } }} />
  </article>;
}

export function ReaderBookLeaves({ stageRef, containerRef, page, pageOne, leaves, content, onUpdate, onRemove, arrival, onArrivalSettled }: {
  stageRef: RefObject<HTMLDivElement | null>; containerRef: RefObject<HTMLDivElement | null>;
  page: number; pageOne?: number | null; leaves: readonly BookLeaf[]; content: BookLeafContent;
  onUpdate: (id: string, patch: Partial<Pick<BookLeaf, "note" | "side" | "cover">>) => boolean;
  onRemove: (id: string) => boolean;
  arrival?: { id: string; rect: DOMRect; page: number };
  onArrivalSettled: (id: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [presentation, setPresentation] = useState<SpreadPresentation>();
  const physicalPage = presentation?.page;
  const lastPhysicalPage = useRef<number | undefined>(undefined);
  const [raised, setRaised] = useState<string[]>([]);
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [scene, setScene] = useState<SceneRequest>();
  const sceneRef = useRef<SceneRequest | undefined>(undefined);
  const inventoryRef = useRef(leaves);
  inventoryRef.current = leaves;
  const groupRefs = useRef(new Map<number, HTMLDivElement>());
  const raise = useCallback((id: string) => setRaised(old => old.at(-1) === id ? old : [...old.filter(value => value !== id), id]), []);
  useLayoutEffect(() => {
    if (!arrival) return;
    raise(arrival.id);
    // A new leaf is inserted on the right even when this spread was entered
    // backwards. Retain that orientation after the arrival animation retires.
    setPresentation(old => old?.page === arrival.page && old.folded.get(arrival.id) !== "right"
      ? { ...old, folded: new Map(old.folded).set(arrival.id, "right") } : old);
  }, [arrival, raise, physicalPage]);
  const pendingArrival = useRef(arrival);
  pendingArrival.current = arrival;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const pending = pendingArrival.current;
      if (pending) queueMicrotask(() => { if (!mounted.current) onArrivalSettled(pending.id); });
    };
  }, [onArrivalSettled]);
  useLayoutEffect(() => {
    if (arrival && physicalPage !== undefined && physicalPage !== arrival.page) onArrivalSettled(arrival.id);
  }, [arrival, physicalPage, onArrivalSettled]);
  useLayoutEffect(() => {
    const stage = stageRef.current, container = containerRef.current, host = hostRef.current;
    if (!stage || !container || !host) return;
    setStage(stage);
    let frame = 0;
    let observedPage: HTMLElement | undefined;
    let publishedPage: number | undefined;
    let geometry = "";
    const measure = () => {
      frame = 0;
      const right = rightBookPage(container, page, pageOne), bounds = stage.getBoundingClientRect();
      if (right?.node !== observedPage) {
        if (observedPage) resize.unobserve(observedPage);
        observedPage = right?.node;
        if (observedPage) resize.observe(observedPage);
      }
      if (right && right.rect.right > bounds.left && right.rect.left < bounds.right && right.rect.bottom > bounds.top && right.rect.top < bounds.bottom) {
        const { rect, node } = right;
        const style = getComputedStyle(node);
        const width = parseFloat(style.width), height = parseFloat(style.height);
        if (width > 0 && height > 0) {
          // Keep the note's layout in untransformed page coordinates. Follow
          // the PDF spread's visual transform on a single shared host instead
          // of resizing and reflowing every sheet at every animation frame.
          const dimensions = `${Math.min(290, width * .68)}:${height}`;
          if (dimensions !== geometry) {
            geometry = dimensions;
            host.style.setProperty("--book-leaf-width", `${Math.min(290, width * .68)}px`);
            host.style.setProperty("--book-leaf-height", `${height}px`);
          }
          host.style.transform = `translate(${rect.left - bounds.left}px, ${rect.top - bounds.top}px) scale(${rect.width / width}, ${rect.height / height})`;
          host.style.visibility = "visible";
          host.dataset.placedBookPage = String(right.page);
          host.dataset.bookPageWidth = String(width);
          if (publishedPage !== right.page) {
            publishedPage = right.page;
            const previous = lastPhysicalPage.current;
            if (previous !== right.page) {
              lastPhysicalPage.current = right.page;
              if (previous !== undefined) setRaised([]);
              setPresentation({ page: right.page, entered: previous === undefined ? undefined : entrySide(previous, right.page), folded: new Map() });
            }
          }
        } else { host.style.visibility = "hidden"; delete host.dataset.placedBookPage; }
      } else { host.style.visibility = "hidden"; delete host.dataset.placedBookPage; }
      // WAAPI transforms do not produce ResizeObserver notifications. Track
      // the real animation lifetime, not a guessed 450 ms timeout.
      const spread = right?.node.closest(".spread");
      const viewer = container.querySelector(".pdfViewer");
      if ([spread, viewer].some(element => element?.getAnimations().some(animation => animation.pending || animation.playState === "running"))) queue();
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(queue); resize.observe(stage); resize.observe(container);
    const viewer = container.querySelector(".pdfViewer"); if (viewer) resize.observe(viewer);
    const mutation = new MutationObserver(records => {
      if (records.some(record => record.type === "childList" || (record.target instanceof HTMLElement && record.target.matches(".pdfjs-viewer__container, .pdfViewer, .spread, .page")))) queue();
    });
    mutation.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "data-clearance-animating"] });
    container.addEventListener("scroll", queue, { passive: true }); measure();
    return () => { cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect(); container.removeEventListener("scroll", queue); };
  }, [stageRef, containerRef, page, pageOne]);
  // Admit the destination presentation before any curl frame. The keyed group
  // becomes the live page at landing: no second cover load or editor remount.
  useLayoutEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const unregister = registerBookLeafCurlScene(node, {
      prepare(source, target, width, height, signal) {
        if (!inventoryRef.current.some(leaf => leaf.page === source || leaf.page === target)) return Promise.resolve({ source: {}, target: {} });
        return new Promise<BookLeafCurlScene>((resolve, reject) => {
          if (signal.aborted) { reject(signal.reason); return; }
          const request = { source, target, width, height, signal, resolve, reject };
          sceneRef.current = request;
          signal.addEventListener("abort", () => {
            reject(signal.reason);
            if (sceneRef.current === request) { sceneRef.current = undefined; setScene(undefined); }
          }, { once: true });
          setScene(request);
        });
      },
      ready(target) {
        const host = hostRef.current;
        return host?.dataset.placedBookPage === String(target) && groupRefs.current.get(target)?.dataset.live === "true";
      },
    });
    return () => { unregister(); sceneRef.current?.reject(new DOMException("Bookmark presentation retired", "AbortError")); };
  }, [stageRef]);
  useLayoutEffect(() => {
    if (!scene || !stage) return;
    let disposed = false;
    let frame = 0, timer = 0;
    const capture = () => {
      if (disposed || scene.signal.aborted) return;
      const result: BookLeafCurlScene = { source: {}, target: {} };
      try {
        const host = hostRef.current;
        const liveWidth = Number(host?.dataset.bookPageWidth);
        // The source group already uses its actual page dimensions; staged
        // groups use the admitted curl dimensions until the new page is laid out.
        const sourceWidth = liveWidth > 0 ? liveWidth : scene.width;
        result.source = captureStackFaces(groupRefs.current.get(scene.source), sourceWidth);
        result.target = captureStackFaces(groupRefs.current.get(scene.target), scene.width);
        if (scene.signal.aborted) releaseBookLeafScene(result); else scene.resolve(result);
      } catch (error) { releaseBookLeafScene(result); scene.reject(error); }
    };
    // Decode already-admitted covers where possible; a missing/failed artwork
    // must not hold the page-turn indefinitely. The staged DOM stays mounted.
    frame = requestAnimationFrame(() => {
      const images = [...(groupRefs.current.get(scene.target)?.querySelectorAll("img") ?? [])];
      let captured = false;
      const once = () => { if (captured || disposed) return; captured = true; clearTimeout(timer); capture(); };
      timer = window.setTimeout(once, 400);
      void Promise.allSettled(images.map(image => image.decode())).then(once);
    });
    return () => { disposed = true; cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [scene, stage]);
  const rank = (id: string) => arrival?.id === id ? raised.length : raised.indexOf(id);
  const pages = [...new Set([physicalPage, scene?.source, scene?.target].filter((value): value is number => value !== undefined))];
  // Preserve the same keyed source and destination nodes while the curl owns
  // the presentation; only the destination becomes interactive at landing.
  return <div className="plato-book-leaves">
    <div ref={hostRef} className="plato-book-leaf-placement">
      {stage && pages.map(physical => {
        const live = physical === physicalPage;
        const entered = live ? presentation?.entered : scene?.target === physical ? entrySide(scene.source, scene.target) : undefined;
        const visible = leaves.filter(leaf => leaf.page === physical).map(leaf => {
          const side = live && arrival?.id === leaf.id ? "right" : (live ? presentation?.folded.get(leaf.id) : undefined) ?? entered ?? leaf.side;
          return side === leaf.side ? leaf : { ...leaf, side };
        });
        // Turning a pile over reverses its natural order. Independently
        // folded or raised sheets still sit on top of their destination pile.
        const ordered = entered === "left" ? [...visible].reverse() : [...visible];
        if (live) ordered.sort((a, b) => rank(a.id) - rank(b.id));
        const depths = new Map<string, number>();
        for (const side of ["right", "left"] as const) {
          ordered.filter(leaf => leaf.side === side).reverse().forEach((leaf, depth) => depths.set(leaf.id, depth));
        }
        const previewStyle = !live && scene ? { "--book-leaf-width": `${Math.min(290, scene.width * .68)}px`, "--book-leaf-height": `${scene.height}px` } as CSSProperties : undefined;
        return <div key={physical} ref={element => { if (element) groupRefs.current.set(physical, element); else groupRefs.current.delete(physical); }}
          className="plato-book-leaf-group" data-live={live ? "true" : undefined} style={previewStyle} inert={!live} aria-hidden={!live || undefined}>
          {visible.filter(leaf => live || depths.get(leaf.id)! < 2).map(leaf => {
            const depth = depths.get(leaf.id)!;
            return <PaperLeaf key={leaf.id} leaf={leaf} content={content} depth={depth} showThrough={depth === 0 && visible.some(other => other.side === leaf.side && depths.get(other.id) === 1)}
              stage={stage} preview={!live} onRaise={() => raise(leaf.id)} onUpdate={patch => {
                const accepted = onUpdate(leaf.id, patch);
                if (accepted && patch.side !== undefined) {
                  const side = patch.side;
                  setPresentation(old => old?.page === physical ? { ...old, folded: new Map(old.folded).set(leaf.id, side) } : old);
                }
                return accepted;
              }} onRemove={() => onRemove(leaf.id)} onArrivalSettled={onArrivalSettled} arrival={live && arrival?.id === leaf.id ? arrival.rect : undefined} />;
          })}
        </div>;
      })}
    </div>
  </div>;
}
