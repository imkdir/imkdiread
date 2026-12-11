import { useCallback, useLayoutEffect, useRef, useState, type RefObject, type CSSProperties } from "react";
import { PdfCover } from "../PdfCover";
import { rightBookPage } from "../../ui/pdf/bookLeafPlacement";
import { registerBookLeafCurlScene, releaseBookLeafScene, type BookLeafCurlScene, type BookLeafFaces, type BookLeafSide } from "../../ui/pdf/bookLeafCurlScene";
import { useBookLeafCurl } from "../../ui/pdf/useBookLeafCurl";
import { PanelButton } from "../../ui/panel";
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

const BOOK_LEAF_PAGE_RATIO = .68;
// Page rectangles and the on-screen cap use the same CSS pixel units.
const BOOK_LEAF_MAX_WIDTH = 290;

function bookLeafSizing(pageWidth: number, pageHeight: number): CSSProperties & Record<`--book-leaf-${string}`, string> {
  const width = Math.min(BOOK_LEAF_MAX_WIDTH, pageWidth * BOOK_LEAF_PAGE_RATIO);
  return {
    "--book-leaf-width": `${width}px`,
    "--book-leaf-height": `${pageHeight}px`,
    "--book-leaf-scale": String(width / BOOK_LEAF_MAX_WIDTH),
  };
}

/** Rasterize the small paper's displayed content for the cylindrical fold.
 * Keep the live note editable when flat; rasterization never exports the note. */
function leafTexture(leaf: HTMLElement, paperOpacity = 1) {
  leaf.dataset.captureFront = "true";
  try { return captureFront(leaf, paperOpacity); } finally { delete leaf.dataset.captureFront; }
}
function captureFront(leaf: HTMLElement, paperOpacity: number) {
  const rect = leaf.getBoundingClientRect();
  const style = getComputedStyle(leaf);
  const width = parseFloat(style.width), height = parseFloat(style.height);
  const sx = rect.width / width, sy = rect.height / height;
  const ratio = Math.min(2, 1200 / Math.max(rect.width, rect.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.width * ratio)); canvas.height = Math.max(1, Math.round(rect.height * ratio));
  const ctx = canvas.getContext("2d")!;
  // DOM range rectangles include the spread transform. Paint all dimensions
  // and CSS font sizes in one coordinate space before scaling the texture.
  ctx.scale(canvas.width / width, canvas.height / height);
  const x = (left: number) => (left - rect.left) / sx;
  const y = (top: number) => (top - rect.top) / sy;
  ctx.globalAlpha = paperOpacity;
  ctx.fillStyle = style.getPropertyValue("--book-leaf-paper");
  ctx.fillRect(0, 0, width, height);
  ctx.globalAlpha = 1;
  const cover = leaf.querySelector("img");
  if (cover?.complete && cover.naturalWidth) {
    const box = cover.getBoundingClientRect();
    const coverWidth = box.width / sx, coverHeight = box.height / sy;
    if (coverWidth && coverHeight) {
      const scale = Math.max(coverWidth / cover.naturalWidth, coverHeight / cover.naturalHeight);
      try {
        ctx.drawImage(cover, (cover.naturalWidth - coverWidth / scale) / 2, 0, coverWidth / scale, coverHeight / scale,
          x(box.left), y(box.top), coverWidth, coverHeight);
      } catch { /* An unavailable cover does not block turning. */ }
    }
  }
  const content = leaf.querySelector<HTMLElement>(".plato-book-leaf__content");
  const clip = content?.getBoundingClientRect() ?? rect;
  ctx.beginPath();
  ctx.rect(0, Math.max(0, y(clip.top)), width, Math.min(height, clip.height / sy));
  ctx.clip();
  ctx.textBaseline = "alphabetic";
  const setType = (type: CSSStyleDeclaration) => {
    ctx.font = `${type.fontStyle} ${type.fontWeight} ${type.fontSize} ${type.fontFamily}`;
    ctx.fillStyle = type.color;
    if ("letterSpacing" in ctx) ctx.letterSpacing = type.letterSpacing === "normal" ? "0px" : type.letterSpacing;
    const metrics = ctx.measureText("M");
    const ascent = metrics.fontBoundingBoxAscent ?? parseFloat(type.fontSize) * .8;
    const descent = metrics.fontBoundingBoxDescent ?? parseFloat(type.fontSize) * .2;
    return (box: DOMRect) => y(box.top) + (box.height / sy + ascent - descent) / 2;
  };
  // Follow the editable DOM's wrapping, including the separate float of the
  // drop cap. Canvas's 'top' baseline is an em-box edge, not a Range edge.
  for (const element of leaf.querySelectorAll<HTMLElement>("[data-leaf-text], .detail-action-metadata")) {
    const bounds = element.getBoundingClientRect();
    if (bounds.bottom <= rect.top || bounds.top >= rect.bottom) continue;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.textContent ?? "";
      const runStyle = getComputedStyle(node.parentElement ?? element);
      const baseline = setType(runStyle);
      let start = 0, run = "", line: DOMRect | undefined;
      const flush = () => { if (run && line) ctx.fillText(run, x(line.left), baseline(line)); run = ""; };
      for (const char of text) {
        range.setStart(node, start); start += char.length; range.setEnd(node, start);
        const box = range.getBoundingClientRect();
        if (!box.height || box.bottom <= rect.top || box.top >= rect.bottom) continue;
        if (element.hasAttribute("data-leaf-text") && node === element.firstChild && start === char.length && /\S/u.test(char)) {
          ctx.save();
          const dropBaseline = setType(getComputedStyle(element, "::first-letter"));
          ctx.fillText(char, x(box.left), dropBaseline(box)); ctx.restore();
          continue;
        }
        if (line && Math.abs(box.top - line.top) > .5 * sy) flush();
        if (!run) line = box;
        run += char;
      }
      flush();
    }
  }
  return canvas;
}

/** Capture just the two visible sheets of each side. Left-facing paper has
 * mirrored ink through its surface, exactly as in the live presentation. */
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
        ctx.fillStyle = getComputedStyle(sheet).getPropertyValue("--book-leaf-paper");
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
        ctx.save(); ctx.globalAlpha = .16; ctx.translate(canvas.width, 0); ctx.scale(-1, 1);
        ctx.drawImage(ink, 0, 0, canvas.width, canvas.height); ctx.restore();
      } else ctx.drawImage(ink, 0, 0, canvas.width, canvas.height);
      ink.width = ink.height = 0;
    }
    // Use layout width rather than the visual transform on the live host.
    faces[side] = { canvas, widthFraction: Math.min(1, parseFloat(getComputedStyle(top).width) / pageWidth) };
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
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const alive = useRef(true);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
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
    // The held Work Info panel can be wider than the leaf it becomes.
    // Start from its center without temporarily enlarging the new leaf.
    const startWidth = Math.min(arrival.width, target.width);
    const startLeft = arrival.left + (arrival.width - startWidth) / 2;
    const dx = (startLeft - target.left - (leaf.side === "left" ? target.width - startWidth : 0)) / sx;
    const dy = (arrival.top - target.top) / sy;
    const animation = node.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${startWidth / target.width}, ${arrival.height / target.height})` },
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
  return <article ref={ref} className="plato-book-leaf" data-side={leaf.side} data-depth={depth} data-active={depth === 0 || undefined} data-editing={editing || undefined}
    data-show-through={showThrough || undefined} inert={preview || depth !== 0 || Boolean(arrival)} hidden={depth > 1}
    style={{ zIndex: depth === 0 ? 2 : 1 }}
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
    <div className="plato-book-leaf__removal" data-confirming={confirmingRemoval || undefined}
      onPointerDown={event => event.stopPropagation()}>
      <PanelButton variant="icon" size="sm" icon={confirmingRemoval ? "trash-confirm" : "trash"} type="button"
        tone={confirmingRemoval ? "danger" : "default"}
        aria-label={confirmingRemoval ? "Confirm bookmark removal" : "Remove bookmark"}
        aria-pressed={confirmingRemoval} title={confirmingRemoval ? "Confirm removal" : "Remove bookmark"}
        onBlur={() => setConfirmingRemoval(false)}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === "Escape" && confirmingRemoval) {
            event.preventDefault();
            setConfirmingRemoval(false);
          }
        }}
        onClick={() => {
          if (stage.dataset.bookLeafTransfer || stage.dataset.bookLeafCurling || stage.dataset.pdfPageCurling) return;
          if (confirmingRemoval) {
            if (onRemove()) setConfirmingRemoval(false);
          } else setConfirmingRemoval(true);
        }} />
    </div>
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
  useLayoutEffect(() => { inventoryRef.current = leaves; }, [leaves]);
  const groupRefs = useRef(new Map<number, HTMLDivElement>());
  const raise = useCallback((id: string) => setRaised(old => old.at(-1) === id ? old : [...old.filter(value => value !== id), id]), []);
  const [prevArrival, setPrevArrival] = useState<{ arrival: typeof arrival; physicalPage: number | undefined }>({ arrival, physicalPage });
  if (prevArrival.arrival !== arrival || prevArrival.physicalPage !== physicalPage) {
    setPrevArrival({ arrival, physicalPage });
    if (arrival) {
      setRaised(old => old.at(-1) === arrival.id ? old : [...old.filter(value => value !== arrival.id), arrival.id]);
      // A new leaf is inserted on the right even when this spread was entered
      // backwards. Retain that orientation after the arrival animation retires.
      setPresentation(old => old?.page === arrival.page && old.folded.get(arrival.id) !== "right"
        ? { ...old, folded: new Map(old.folded).set(arrival.id, "right") } : old);
    }
  }
  const pendingArrival = useRef(arrival);
  useLayoutEffect(() => { pendingArrival.current = arrival; }, [arrival]);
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
        const { rect } = right;
        // Use the displayed page dimensions here and for staged curl faces.
        // A spread transform can change the width at which the cap takes effect.
        const dimensions = `${rect.width}:${rect.height}`;
        if (dimensions !== geometry) {
          geometry = dimensions;
          for (const [name, value] of Object.entries(bookLeafSizing(rect.width, rect.height))) host.style.setProperty(name, value);
        }
        host.style.transform = `translate(${rect.left - bounds.left}px, ${rect.top - bounds.top}px)`;
        host.style.visibility = "visible";
        host.dataset.placedBookPage = String(right.page);
        host.dataset.bookPageWidth = String(rect.width);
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
    const sync = () => { cancelAnimationFrame(frame); measure(); };
    stage.addEventListener("pdfviewportchange", sync);
    container.addEventListener("scroll", queue, { passive: true }); measure();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutation.disconnect();
      stage.removeEventListener("pdfviewportchange", sync);
      container.removeEventListener("scroll", queue);
    };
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
        const previewStyle = !live && scene ? bookLeafSizing(scene.width, scene.height) : undefined;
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
