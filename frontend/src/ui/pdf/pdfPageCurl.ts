import { AnnotationMode, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import { curlBands, pageCurlLeaves } from "./pageCurlGeometry";
import { advancePageCurlMotion, createPageCurlMotion, pageCurlDragDistance, pageCurlLanding, PAGE_CURL_STEP, PAGE_CURL_MAX_SPEED, PAGE_CURL_MAX_FRAME_SECONDS, PAGE_CURL_MAX_VERTICAL_SPEED, type PageCurlMotion } from "./pageCurlMotion";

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
// A displayed PDF.js page can have its geometry before its canvas is ready.
// Use that geometry to admit a curl and rasterize the cold front if needed.
function leafRect(viewer: PDFViewer, index: number) {
  const div: HTMLElement | undefined = viewer.getPageView(index - 1)?.div;
  if (!div?.isConnected) return undefined;
  const surface = div.querySelector<HTMLElement>(".canvasWrapper");
  const rect = surface?.getBoundingClientRect();
  if (rect?.width && rect.height) return rect;
  // The page border is a gutter, not part of the raster. Using the content
  // rectangle also keeps the geometry stable as the canvas is installed.
  const bounds = div.getBoundingClientRect();
  if (!div.offsetWidth || !div.offsetHeight || !div.clientWidth || !div.clientHeight) return undefined;
  const sx = bounds.width / div.offsetWidth, sy = bounds.height / div.offsetHeight;
  return new DOMRect(bounds.left + div.clientLeft * sx, bounds.top + div.clientTop * sy,
    div.clientWidth * sx, div.clientHeight * sy);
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
  x: number; y: number; anchor: number; distance: number; vertical: number; velocity: number; verticalVelocity: number; lastTime: number; lastDistance: number; lastVertical: number; scale: number;
  front?: HTMLCanvasElement; back?: HTMLCanvasElement; under?: HTMLCanvasElement;
  controller: AbortController; frame: number; preparation?: Promise<void>; displayedDistance: number; displayedVertical: number; released: boolean; failed: boolean; reduced: boolean;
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
      const rect = leafRect(viewer, leaves.front);
      if (!rect) continue;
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
    if (g.pointer !== undefined && g.handle?.hasPointerCapture(g.pointer)) g.handle.releasePointerCapture(g.pointer);
    for (const canvas of [g.front, g.back, g.under]) if (canvas) canvas.width = canvas.height = 0;
    overlay.hidden = true; overlay.width = overlay.height = 0;
    queueMeasure();
  }
  function cancel() { if (current) release(current); }
  // Keep a low-volume breadcrumb for actual non-animated paths, rather than
  // logging every frame or inferring the reason from the resulting page.
  function cancelFor(reason: string) {
    if (!current) return;
    console.debug("[PDF curl] cancelled:", reason);
    cancel();
  }
  function scaleChanged() {
    // PDF.js can announce a preset/fit scale that resolves to the same scale.
    // A real scale change invalidates the captured coordinate system; a
    // repeated announcement must not make a released leaf disappear.
    if (current && !committing && Math.abs(viewer.currentScale - current.scale) > .0001) cancelFor("scale changed");
    queueMeasure();
  }
  function sameRect(a: DOMRect, b: DOMRect) {
    return Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 &&
      Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
  }
  function geometryChanged() {
    // ResizeObserver delivers an initial observation, and scroll events may
    // report an unchanged position. Neither should retire an admitted turn.
    const g = current;
    if (g && !committing) {
      const rect = leafRect(viewer, g.leaves.front);
      if (!rect || !sameRect(g.rect, rect) || !sameRect(g.stageRect, stage.getBoundingClientRect())) cancelFor("viewport geometry changed");
    }
    queueMeasure();
  }
  function pageChanged() {
    const g = current;
    if (g && !committing) {
      const leaves = pageCurlLeaves(viewer.currentPageNumber, pdf.numPages, pageOne, g.direction);
      // PDF.js may change its current page within the same spread.
      if (!leaves || leaves.front !== g.leaves.front || leaves.target !== g.leaves.target) cancelFor("spread changed externally");
    }
    queueMeasure();
  }
  function begin(event: PointerEvent, direction: Direction) {
    const selection = window.getSelection();
    if (disposed || current || !event.isPrimary || event.button !== 0 || !canStart() || (selection && !selection.isCollapsed)) return;
    const leaves = pageCurlLeaves(viewer.currentPageNumber, pdf.numPages, pageOne, direction);
    if (!leaves) return;
    const rect = leafRect(viewer, leaves.front), stageRect = stage.getBoundingClientRect();
    if (!rect || !stageRect.width || !stageRect.height) return;
    event.preventDefault(); event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    container.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const g: Gesture = { pointer: event.pointerId, handle, direction, leaves, rect, stageRect, x: event.clientX, y: event.clientY,
      anchor: Math.min(rect.height, Math.max(0, event.clientY - rect.top)), distance: 0, vertical: 0, velocity: 0, verticalVelocity: 0, lastTime: event.timeStamp, lastDistance: 0, lastVertical: 0, scale: viewer.currentScale,
      controller: new AbortController(), frame: 0,
      displayedDistance: 0, displayedVertical: 0, released: false, failed: false, reduced };
    current = g;
    if (!reduced) {
      g.preparation = prepare(g);
      void g.preparation.then(() => { if (current === g && !g.released) scheduleDraw(g); });
    }
  }
  async function prepare(g: Gesture) {
    const leaves = g.leaves;
    // At most three rasters (including a cold front), from the live leased document. Never
    // destroy or clean up a PDF page that the regular viewer may still own.
    const load = async (index: number, key: "front" | "back" | "under") => {
      const image = await texture(pdf, viewer, index, g.controller.signal);
      if (current !== g) { image.width = image.height = 0; return; }
      g[key] = image;
    };
    try {
      await Promise.all([load(leaves.front, "front"), load(leaves.back, "back"),
        ...(leaves.under === undefined ? [] : [load(leaves.under, "under")])]);
    } catch {
      if (current === g) {
        console.debug("[PDF curl] raster preparation failed; animation unavailable");
        g.failed = true; g.controller.abort(); overlay.hidden = true;
      }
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
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onNavigate(leaves.target); return true;
    }
    const rect = leafRect(viewer, leaves.front), stageRect = stage.getBoundingClientRect();
    if (!rect || !stageRect.width || !stageRect.height) {
      console.debug("[PDF curl] page geometry unavailable; navigating without animation");
      onNavigate(leaves.target); return true;
    }
    const g: Gesture = { direction, leaves, rect, stageRect, x: direction === 1 ? rect.right : rect.left, y: rect.top + rect.height * .78,
      anchor: rect.height * .78, distance: 0, vertical: 0, velocity: 0, verticalVelocity: 0, lastTime: 0, lastDistance: 0, lastVertical: 0, scale: viewer.currentScale,
      controller: new AbortController(), frame: 0,
      displayedDistance: 0, displayedVertical: 0, released: true, failed: false, reduced: false };
    current = g;
    g.preparation = prepare(g);
    void g.preparation.then(() => {
      if (current !== g) return;
      if (g.failed) { finish(g, true); return; }
      animateProgrammatic(g);
    });
    return true;
  }
  function draw(g: Gesture) {
    const { front, back } = g;
    if (!front || !back || (g.leaves.under !== undefined && !g.under) || g.failed || g.reduced) return;
    if (g.distance < .5) {
      overlay.hidden = true; g.displayedDistance = 0; g.displayedVertical = 0; return;
    }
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
      ctx.drawImage(band.back ? back : front, 0, 0, w, h);
      if (band.shade) { ctx.fillStyle = `rgba(0,0,0,${band.shade})`; ctx.fillRect(0, 0, w, h); }
      ctx.restore();
    }
    overlay.hidden = false;
    g.displayedDistance = g.distance; g.displayedVertical = g.vertical;
  }
  function scheduleDraw(g: Gesture) {
    if (!g.frame) g.frame = requestAnimationFrame(() => { g.frame = 0; if (current === g) draw(g); });
  }
  function pointerDistance(g: Gesture, event: PointerEvent) {
    // Keep raw pointer travel for velocity, even outside the visible fold.
    return (g.x - event.clientX) * g.direction;
  }
  function sampleVelocity(previous: number, delta: number, dt: number) {
    // Use the actual sampling interval, not an invented short flick after
    // a long pause. Coalesced pointer samples preserve real recent motion.
    const next = delta / dt;
    if (dt > 100) return next;
    // A reversal is intentional new momentum, not the tail of the old flick.
    // Otherwise smooth short noisy samples with a time-based filter.
    return next * previous < 0 ? next : previous + (next - previous) * (1 - Math.exp(-dt / 18));
  }
  function update(g: Gesture, event: PointerEvent) {
    const distance = pointerDistance(g, event), vertical = event.clientY - g.y;
    const dt = event.timeStamp - g.lastTime;
    if (dt < 0) return;
    if (dt > 0) {
      g.velocity = sampleVelocity(g.velocity, distance - g.lastDistance, dt);
      g.verticalVelocity = sampleVelocity(g.verticalVelocity, vertical - g.lastVertical, dt);
      g.lastTime = event.timeStamp; g.lastDistance = distance; g.lastVertical = vertical;
    }
    g.distance = pageCurlDragDistance(distance, g.rect.width); g.vertical = vertical;
  }
  function move(event: PointerEvent) {
    const g = current; if (!g || g.released || event.pointerId !== g.pointer) return;
    event.preventDefault(); event.stopPropagation();
    for (const sample of event.getCoalescedEvents?.() ?? []) update(g, sample);
    update(g, event); scheduleDraw(g);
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
    if (pointerDistance(g, event) !== g.lastDistance || event.clientY - g.y !== g.lastVertical) update(g, event);
    else {
      const age = Math.max(0, event.timeStamp - g.lastTime);
      const retained = age > 100 ? 0 : Math.exp(-Math.max(0, age - 20) / 35);
      g.velocity *= retained; g.verticalVelocity *= retained;
    }
    const motion = createPageCurlMotion(g.distance, g.rect.width, g.velocity, g.vertical, g.rect.height, g.verticalVelocity);
    g.released = true;
    cancelAnimationFrame(g.frame); g.frame = 0;
    if (g.reduced) { finish(g, pageCurlLanding(motion)); return; }
    // A fast release may precede the texture render. Hold the release sample
    // and wait for the admitted preparation, not an instant navigation.
    void g.preparation?.then(() => {
      if (current !== g) return;
      if (g.failed) { finish(g, pageCurlLanding(motion)); return; }
      const distance = motion.progress * 2 * g.rect.width;
      const vertical = motion.vertical * g.rect.height;
      // Reconstruct a missed portion of the gesture before applying the
      // original signed momentum. No replay for normal, already-painted moves.
      const gap = Math.abs(distance - g.displayedDistance) / (2 * g.rect.width);
      const verticalGap = Math.abs(vertical - g.displayedVertical) / g.rect.height;
      if ((g.displayedDistance === 0 && distance >= .5) ||
          gap > PAGE_CURL_MAX_SPEED * PAGE_CURL_STEP || verticalGap > PAGE_CURL_MAX_VERTICAL_SPEED * PAGE_CURL_STEP) {
        animatePose(g, distance, vertical, () => settle(g, motion));
      } else settle(g, motion);
    });
  }
  function finishAfterPaint(g: Gesture, commit: boolean) {
    // Keep the final fold in the overlay for a paint. Retiring it in the
    // same callback as draw would discard the frame before compositing.
    g.frame = requestAnimationFrame(() => finish(g, commit));
  }
  function settle(g: Gesture, motion: PageCurlMotion) {
    let last = performance.now(), accumulated = 0;
    const step = (now: number) => {
      if (current !== g) return;
      accumulated += Math.min(PAGE_CURL_MAX_FRAME_SECONDS, Math.max(0, (now - last) / 1000)); last = now;
      while (accumulated >= PAGE_CURL_STEP && motion.landing === undefined) {
        advancePageCurlMotion(motion); accumulated -= PAGE_CURL_STEP;
      }
      g.distance = motion.progress * 2 * g.rect.width;
      g.vertical = motion.vertical * g.rect.height;
      draw(g);
      if (motion.landing === undefined) g.frame = requestAnimationFrame(step);
      else finishAfterPaint(g, motion.landing);
    };
    g.frame = requestAnimationFrame(step);
  }
  // Capped interpolation for the part of a gesture that could not be painted
  // and for intentional keyboard/button turns. Smoothstep's peak slope is 1.5.
  function animatePose(g: Gesture, distance: number, vertical: number, done: () => void, programmatic = false) {
    const initial = g.displayedDistance, initialVertical = g.displayedVertical;
    const duration = Math.max(programmatic ? .12 : 2 * PAGE_CURL_STEP,
      1.5 * Math.abs(distance - initial) / (2 * g.rect.width * PAGE_CURL_MAX_SPEED),
      1.5 * Math.abs(vertical - initialVertical) / (g.rect.height * PAGE_CURL_MAX_VERTICAL_SPEED));
    let elapsed = 0, last = performance.now();
    const step = (now: number) => {
      if (current !== g) return;
      elapsed += Math.min(PAGE_CURL_MAX_FRAME_SECONDS, Math.max(0, (now - last) / 1000)); last = now;
      const t = Math.min(1, elapsed / duration), eased = t * t * (3 - 2 * t);
      g.distance = initial + (distance - initial) * eased;
      g.vertical = programmatic ? -g.rect.height * .12 * Math.sin(Math.PI * t) : initialVertical + (vertical - initialVertical) * eased;
      draw(g);
      if (t < 1) g.frame = requestAnimationFrame(step); else done();
    };
    g.frame = requestAnimationFrame(step);
  }
  function animateProgrammatic(g: Gesture) {
    animatePose(g, 2 * g.rect.width, 0, () => finishAfterPaint(g, true), true);
  }
  function pointerCancel(event: PointerEvent) {
    const g = current;
    if (!g || g.pointer !== event.pointerId || g.released) return;
    // Unexpected capture loss used to erase a visible fold in one frame.
    // Keep cancellation non-navigating, but visibly return the lifted leaf.
    if (g.reduced || g.failed || g.displayedDistance < .5) { cancel(); return; }
    g.released = true;
    cancelAnimationFrame(g.frame); g.frame = 0;
    animatePose(g, 0, 0, () => finishAfterPaint(g, false));
  }
  function key(event: KeyboardEvent) {
    if (!current) return;
    if (event.key === "Escape") { cancel(); event.preventDefault(); event.stopPropagation(); }
    else if (current.pointer !== undefined && !current.released && (event.code === "Space" || event.key.startsWith("Arrow"))) cancel();
  }
  function click(event: MouseEvent) { event.preventDefault(); event.stopPropagation(); }
  hitLayer.addEventListener("pointermove", move); hitLayer.addEventListener("pointerup", up);
  hitLayer.addEventListener("pointercancel", pointerCancel); hitLayer.addEventListener("lostpointercapture", pointerCancel); hitLayer.addEventListener("click", click);
  container.addEventListener("scroll", geometryChanged, { passive: true });
  window.addEventListener("keydown", key, true); window.addEventListener("blur", cancel);
  const observer = new ResizeObserver(geometryChanged); observer.observe(container); observer.observe(stage);
  const off = [subscribe("pagechanging", pageChanged), subscribe("scalechanging", scaleChanged), subscribe("pagerendered", queueMeasure)];
  queueMeasure();
  const dispose = () => {
    disposed = true; cancel(); cancelAnimationFrame(measureFrame); observer.disconnect(); off.forEach(fn => fn());
    container.removeEventListener("scroll", geometryChanged); window.removeEventListener("keydown", key, true); window.removeEventListener("blur", cancel);
    hitLayer.remove(); overlay.remove();
  };
  return { turn, remeasure: queueMeasure, dispose };
}
