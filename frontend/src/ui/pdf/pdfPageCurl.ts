import { AnnotationMode, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import { curlBands, pageCurlLeaves } from "./pageCurlGeometry";
import { advancePageCurlMotion, createPageCurlMotion, pageCurlLanding, PAGE_CURL_STEP } from "./pageCurlMotion";

type Leaves = NonNullable<ReturnType<typeof pageCurlLeaves>>;
type Direction = 1 | -1;
const MAX_TEXTURE_EDGE = 1400;

function snapshot(canvas: HTMLCanvasElement) {
  const copy = document.createElement("canvas");
  const scale = Math.min(1, MAX_TEXTURE_EDGE / Math.max(canvas.width, canvas.height));
  copy.width = Math.max(1, Math.round(canvas.width * scale));
  copy.height = Math.max(1, Math.round(canvas.height * scale));
  copy.getContext("2d")!.drawImage(canvas, 0, 0, copy.width, copy.height);
  return copy;
}
function readyCanvas(viewer: PDFViewer, page: number) {
  const view = viewer.getPageView(page - 1);
  const pageElement: HTMLElement | undefined = view?.div;
  const canvas = pageElement?.querySelector<HTMLCanvasElement>(".canvasWrapper canvas");
  return view?.renderingState === 3 && canvas?.width && canvas.height ? canvas : undefined;
}
async function texture(pdf: PDFDocumentProxy, viewer: PDFViewer, index: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const cached = readyCanvas(viewer, index);
  if (cached) return snapshot(cached);
  const page = await pdf.getPage(index);
  signal.throwIfAborted();
  const original = page.getViewport({ scale: 1, rotation: page.rotate + viewer.pagesRotation });
  const viewport = page.getViewport({ scale: Math.min(2, MAX_TEXTURE_EDGE / Math.max(original.width, original.height)), rotation: page.rotate + viewer.pagesRotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
  try {
    const task = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
    const cancel = () => task.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try { await task.promise; } finally { signal.removeEventListener("abort", cancel); }
    signal.throwIfAborted();
    return canvas;
  } catch (error) { canvas.width = canvas.height = 0; throw error; }
}

interface Gesture {
  pointer?: number; handle?: HTMLElement; direction: Direction; leaves: Leaves; rect: DOMRect; stageRect: DOMRect;
  x: number; y: number; anchor: number; distance: number; vertical: number; velocity: number; verticalVelocity: number; lastTime: number; lastDistance: number;
  front: HTMLCanvasElement; back?: HTMLCanvasElement; under?: HTMLCanvasElement;
  controller: AbortController; frame: number; prepareTimer?: number; released: boolean; failed: boolean; reduced: boolean;
}

/** Owns only transient edge hit targets and a raster overlay. PDF.js keeps the
 * document, real page views, selection, and all persistent navigation state. */
export function installPdfPageCurl({ stage, container, viewer, pdf, pageOne, canStart, onNavigate, subscribe }: {
  stage: HTMLElement; container: HTMLElement; viewer: PDFViewer; pdf: PDFDocumentProxy;
  pageOne?: number | null; canStart: () => boolean; onNavigate: (page: number) => void;
  subscribe: (event: "pagechanging" | "pagerendered" | "scalechanging", callback: () => void) => () => void;
}) {
  const hitLayer = document.createElement("div");
  hitLayer.className = "pdfjs-curl-edges";
  hitLayer.setAttribute("aria-hidden", "true");
  const overlay = document.createElement("canvas");
  overlay.className = "pdfjs-curl-overlay";
  overlay.setAttribute("aria-hidden", "true"); overlay.hidden = true;
  stage.append(hitLayer, overlay);
  let current: Gesture | undefined, measureFrame = 0, disposed = false, committing = false;
  let handles: HTMLElement[] = [];

  function queueMeasure() {
    if (!disposed && !measureFrame) measureFrame = requestAnimationFrame(() => { measureFrame = 0; measure(); });
  }
  function measure() {
    if (disposed || current) return;
    handles.forEach(h => h.remove()); handles = [];
    const bounds = stage.getBoundingClientRect(), viewport = container.getBoundingClientRect();
    for (const direction of [-1, 1] as const) {
      const leaves = pageCurlLeaves(viewer.currentPageNumber, pdf.numPages, pageOne, direction);
      if (!leaves) continue;
      const canvas = readyCanvas(viewer, leaves.front);
      if (!canvas?.isConnected) continue;
      const rect = canvas.getBoundingClientRect();
      const edge = direction === 1 ? rect.right : rect.left;
      const top = Math.max(rect.top, viewport.top), bottom = Math.min(rect.bottom, viewport.bottom);
      if (edge < viewport.left || edge > viewport.right + 1 || bottom - top < 8 || rect.width < 40) continue;
      const hitWidth = Math.min(20, rect.width * .055);
      const handle = document.createElement("div");
      handle.className = "pdfjs-curl-edge";
      handle.dataset.direction = String(direction);
      Object.assign(handle.style, { left: `${(direction === 1 ? edge - hitWidth : edge) - bounds.left}px`, top: `${top - bounds.top}px`, width: `${hitWidth}px`, height: `${bottom - top}px` });
      handle.addEventListener("pointerdown", e => begin(e, direction));
      hitLayer.append(handle); handles.push(handle);
    }
  }
  function release(g: Gesture) {
    if (current !== g) return;
    current = undefined;
    cancelAnimationFrame(g.frame);
    g.controller.abort();
    clearTimeout(g.prepareTimer);
    if (g.pointer !== undefined && g.handle?.hasPointerCapture(g.pointer)) g.handle.releasePointerCapture(g.pointer);
    for (const canvas of [g.front, g.back, g.under]) if (canvas) canvas.width = canvas.height = 0;
    overlay.hidden = true; overlay.width = overlay.height = 0;
    queueMeasure();
  }
  function cancel() { if (current) release(current); }
  function invalidate() { if (!committing) cancel(); queueMeasure(); }
  function begin(event: PointerEvent, direction: Direction) {
    const selection = window.getSelection();
    if (disposed || current || !event.isPrimary || event.button !== 0 || !canStart() || (selection && !selection.isCollapsed)) return;
    const leaves = pageCurlLeaves(viewer.currentPageNumber, pdf.numPages, pageOne, direction);
    const canvas = leaves && readyCanvas(viewer, leaves.front);
    if (!leaves || !canvas?.isConnected) return;
    const rect = canvas.getBoundingClientRect(), stageRect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height || !stageRect.width || !stageRect.height) return;
    event.preventDefault(); event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    container.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const g: Gesture = { pointer: event.pointerId, handle, direction, leaves, rect, stageRect, x: event.clientX, y: event.clientY,
      anchor: Math.min(rect.height, Math.max(0, event.clientY - rect.top)), distance: 0, vertical: 0, velocity: 0, verticalVelocity: 0, lastTime: event.timeStamp, lastDistance: 0,
      front: snapshot(canvas), controller: new AbortController(), frame: 0, released: false, failed: false, reduced };
    current = g;
    if (!reduced) void prepare(g).then(() => { if (current === g && !g.released) scheduleDraw(g); });
  }
  async function prepare(g: Gesture) {
    const leaves = g.leaves;
    // At most two additional rasters, from the live leased document. Never
    // destroy or clean up a PDF page that the regular viewer may still own.
    const load = async (index: number, key: "back" | "under") => {
      const image = await texture(pdf, viewer, index, g.controller.signal);
      if (current !== g) { image.width = image.height = 0; return; }
      g[key] = image;
    };
    try {
      await Promise.all([load(leaves.back, "back"), ...(leaves.under === undefined ? [] : [load(leaves.under, "under")])]);
    } catch {
      if (current === g) { g.failed = true; g.controller.abort(); overlay.hidden = true; }
    }
  }
  // Keyboard and side buttons use the same leaf textures, fold and commit
  // authority as a drag. A busy turn consumes further relative requests.
  function turn(direction: Direction): boolean {
    if (disposed) return false;
    if (current) return true;
    if (!canStart()) return true;
    const leaves = pageCurlLeaves(viewer.currentPageNumber, pdf.numPages, pageOne, direction);
    if (!leaves) return true;
    const canvas = readyCanvas(viewer, leaves.front);
    if (!canvas?.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onNavigate(leaves.target); return true;
    }
    const rect = canvas.getBoundingClientRect(), stageRect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height || !stageRect.width || !stageRect.height) { onNavigate(leaves.target); return true; }
    const g: Gesture = { direction, leaves, rect, stageRect, x: direction === 1 ? rect.right : rect.left, y: rect.top + rect.height * .78,
      anchor: rect.height * .78, distance: 0, vertical: 0, velocity: 0, verticalVelocity: 0, lastTime: 0, lastDistance: 0,
      front: snapshot(canvas), controller: new AbortController(), frame: 0, released: true, failed: false, reduced: false };
    current = g;
    g.prepareTimer = window.setTimeout(() => finish(g, true), 900);
    void prepare(g).then(() => {
      if (current !== g) return;
      clearTimeout(g.prepareTimer);
      if (g.failed) { finish(g, true); return; }
      animateProgrammatic(g, 620);
    });
    return true;
  }
  function draw(g: Gesture) {
    if (!g.back || (g.leaves.under !== undefined && !g.under) || g.failed || g.reduced || g.distance < .5) { overlay.hidden = true; return; }
    const { width: w, height: h } = g.rect;
    const dpr = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(2200000 / (g.stageRect.width * g.stageRect.height)));
    const width = Math.max(1, Math.round(g.stageRect.width * dpr)), height = Math.max(1, Math.round(g.stageRect.height * dpr));
    if (overlay.width !== width || overlay.height !== height) { overlay.width = width; overlay.height = height; }
    const ctx = overlay.getContext("2d"); if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, g.stageRect.width, g.stageRect.height);
    ctx.translate(g.rect.left - g.stageRect.left, g.rect.top - g.stageRect.top);
    // Reveal the next actual page beneath the turning leaf (or the reader
    // surface for an unpaired last/first page).
    ctx.fillStyle = getComputedStyle(stage).backgroundColor || "#202022";
    ctx.fillRect(0, 0, w, h);
    if (g.under) ctx.drawImage(g.under, 0, 0, w, h);
    const { n, bands } = curlBands(w, h, g.direction, g.anchor, g.distance, g.vertical);
    // Cast a soft shadow on the revealed paper, clipped to the original leaf.
    const crease = bands.find(b => b.slope !== 1)?.polygon[0];
    if (crease) {
      const length = Math.min(w * .18, g.distance * .5);
      if (length > 0) {
        const shadow = ctx.createLinearGradient(crease.x, crease.y, crease.x + n.x * length, crease.y + n.y * length);
        shadow.addColorStop(0, `rgba(0,0,0,${.32 * Math.min(1, g.distance / 30, (2 * w - g.distance) / 30)})`); shadow.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = shadow; ctx.fillRect(0, 0, w, h);
      }
    }
    for (const band of bands) {
      const { slope, offset, polygon } = band;
      ctx.save();
      const k = slope - 1;
      ctx.transform(1 + k * n.x * n.x, k * n.x * n.y, k * n.x * n.y, 1 + k * n.y * n.y, offset * n.x, offset * n.y);
      ctx.beginPath(); polygon.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath();
      ctx.clip();
      // A real backside has reverse material coordinates. At a completed
      // turn the geometric reflection makes the printed text read normally.
      if (band.back) { ctx.translate(w, 0); ctx.scale(-1, 1); }
      ctx.drawImage(band.back ? g.back : g.front, 0, 0, w, h);
      if (band.shade) { ctx.fillStyle = `rgba(0,0,0,${band.shade})`; ctx.fillRect(0, 0, w, h); }
      ctx.restore();
    }
    overlay.hidden = false;
  }
  function scheduleDraw(g: Gesture) {
    if (!g.frame) g.frame = requestAnimationFrame(() => { g.frame = 0; if (current === g) draw(g); });
  }
  function pointerDistance(g: Gesture, event: PointerEvent) {
    return Math.max(0, Math.min(2 * g.rect.width, (g.x - event.clientX) * g.direction));
  }
  function sampleVelocity(previous: number, delta: number, dt: number) {
    // After a pause the event interval includes time spent stationary. A
    // fresh movement sample must not inherit that dead time or old velocity.
    if (dt > 100) return delta / 45;
    const next = delta / dt;
    // A reversal is intentional new momentum, not the tail of the old flick.
    // Otherwise smooth short noisy samples with a time-based filter.
    return next * previous < 0 ? next : previous + (next - previous) * (1 - Math.exp(-dt / 18));
  }
  function update(g: Gesture, event: PointerEvent) {
    const distance = pointerDistance(g, event), vertical = event.clientY - g.y;
    const dt = event.timeStamp - g.lastTime;
    if (dt > 0) {
      g.velocity = sampleVelocity(g.velocity, distance - g.lastDistance, dt);
      g.verticalVelocity = sampleVelocity(g.verticalVelocity, vertical - g.vertical, dt);
      g.lastTime = event.timeStamp; g.lastDistance = distance;
    }
    g.distance = distance; g.vertical = vertical;
  }
  function move(event: PointerEvent) {
    const g = current; if (!g || g.released || event.pointerId !== g.pointer) return;
    event.preventDefault(); event.stopPropagation(); update(g, event); scheduleDraw(g);
  }
  function finish(g: Gesture, commit: boolean) {
    if (current !== g) return;
    committing = true;
    try { if (commit) onNavigate(g.leaves.target); } finally { release(g); committing = false; }
  }
  function up(event: PointerEvent) {
    const g = current; if (!g || g.released || event.pointerId !== g.pointer) return;
    event.preventDefault(); event.stopPropagation();
    // Pointerup often repeats the final move. Preserve a recent nudge, but
    // discard stale momentum if the leaf was held still before release.
    if (pointerDistance(g, event) !== g.lastDistance || event.clientY - g.y !== g.vertical) update(g, event);
    else {
      const age = Math.max(0, event.timeStamp - g.lastTime);
      const retained = age > 100 ? 0 : Math.exp(-Math.max(0, age - 20) / 35);
      g.velocity *= retained; g.verticalVelocity *= retained;
    }
    const motion = createPageCurlMotion(g.distance, g.rect.width, g.velocity, g.vertical, g.rect.height, g.verticalVelocity);
    g.released = true;
    if (g.reduced || g.failed || !g.back || (g.leaves.under !== undefined && !g.under)) {
      finish(g, pageCurlLanding(motion)); return;
    }
    cancelAnimationFrame(g.frame);
    let last = performance.now(), accumulated = 0;
    const step = (now: number) => {
      if (current !== g) return;
      // A delayed frame must not leap the leaf across the spread. Substeps
      // make gravity and damping independent of display refresh rate.
      accumulated += Math.min(.05, Math.max(0, (now - last) / 1000)); last = now;
      while (accumulated >= PAGE_CURL_STEP && motion.landing === undefined) {
        advancePageCurlMotion(motion); accumulated -= PAGE_CURL_STEP;
      }
      g.distance = motion.progress * 2 * g.rect.width;
      g.vertical = motion.vertical * g.rect.height;
      draw(g);
      if (motion.landing === undefined) g.frame = requestAnimationFrame(step);
      else finish(g, motion.landing);
    };
    g.frame = requestAnimationFrame(step);
  }
  function animateProgrammatic(g: Gesture, duration: number) {
    cancelAnimationFrame(g.frame);
    const initial = g.distance, end = 2 * g.rect.width, start = performance.now();
    const step = (now: number) => {
      if (current !== g) return;
      const t = Math.min(1, (now - start) / duration);
      const eased = t * t * (3 - 2 * t);
      g.distance = initial + (end - initial) * eased;
      g.vertical = -g.rect.height * .12 * Math.sin(Math.PI * t);
      draw(g);
      if (t < 1) g.frame = requestAnimationFrame(step); else finish(g, true);
    };
    g.frame = requestAnimationFrame(step);
  }
  function pointerCancel(event: PointerEvent) { if (current?.pointer === event.pointerId && !current.released) cancel(); }
  function key(event: KeyboardEvent) {
    if (!current) return;
    if (event.key === "Escape") { cancel(); event.preventDefault(); event.stopPropagation(); }
    else if (current.pointer !== undefined && (event.code === "Space" || event.key.startsWith("Arrow"))) cancel();
  }
  function click(event: MouseEvent) { event.preventDefault(); event.stopPropagation(); }
  hitLayer.addEventListener("pointermove", move); hitLayer.addEventListener("pointerup", up);
  hitLayer.addEventListener("pointercancel", pointerCancel); hitLayer.addEventListener("lostpointercapture", pointerCancel); hitLayer.addEventListener("click", click);
  container.addEventListener("scroll", invalidate, { passive: true });
  window.addEventListener("keydown", key, true); window.addEventListener("blur", cancel);
  const observer = new ResizeObserver(invalidate); observer.observe(container); observer.observe(stage);
  const off = [subscribe("pagechanging", invalidate), subscribe("scalechanging", invalidate), subscribe("pagerendered", queueMeasure)];
  queueMeasure();
  const dispose = () => {
    disposed = true; cancel(); cancelAnimationFrame(measureFrame); observer.disconnect(); off.forEach(fn => fn());
    container.removeEventListener("scroll", invalidate); window.removeEventListener("keydown", key, true); window.removeEventListener("blur", cancel);
    hitLayer.remove(); overlay.remove();
  };
  return { turn, remeasure: queueMeasure, dispose };
}
