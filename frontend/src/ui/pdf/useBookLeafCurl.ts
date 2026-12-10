import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { curlBands } from "./pageCurlGeometry";
import { paintCurlBands } from "./paintCurlBands";
import { paintBookLeafPaper } from "./bookLeafPaper";
import { advancePageCurlMotion, createPageCurlMotion, pageCurlDragDistance, pageCurlLanding, PAGE_CURL_STEP, PAGE_CURL_MAX_FRAME_SECONDS, PAGE_CURL_MAX_SPEED, PAGE_CURL_MAX_VERTICAL_SPEED } from "./pageCurlMotion";

type Sample = { x: number; y: number; time: number };
function velocity(samples: Sample[], now: number) {
  const last = samples.at(-1)!;
  const first = samples[0];
  const elapsed = last.time - first.time;
  if (elapsed < 1 || now - last.time > 100) return { x: 0, y: 0 };
  const freshness = 1 - Math.max(0, Math.min(1, (now - last.time - 25) / 75));
  return { x: (last.x - first.x) / elapsed * freshness, y: (last.y - first.y) / elapsed * freshness };
}

/** A small leaf has the same material geometry and settling model as a PDF
 * page. It owns no PDF document, navigation, or persistent bookmark state. */
export function useBookLeafCurl({ leafRef, edgeRef, stage, side, texture, onTurn, onBegin }: {
  leafRef: RefObject<HTMLElement | null>; edgeRef: RefObject<HTMLDivElement | null>;
  stage: HTMLElement | null; side: "right" | "left";
  texture: (leaf: HTMLElement) => HTMLCanvasElement;
  onTurn: () => void;
  onBegin: () => void;
}) {
  const latest = useRef({ texture, onTurn, onBegin });
  const turnRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { latest.current = { texture, onTurn, onBegin }; }, [texture, onTurn, onBegin]);
  useLayoutEffect(() => {
    const leaf = leafRef.current, edge = edgeRef.current;
    if (!leaf || !edge || !stage) return;
    const direction = side === "right" ? 1 : -1;
    let frame = 0, paintFrame = 0;
    let active: { pointer?: number; rect: DOMRect; stageRect: DOMRect; x: number; y: number; anchor: number; samples: Sample[]; distance: number; vertical: number; paper: HTMLCanvasElement; reverse: HTMLCanvasElement; released: boolean; displayedDistance: number; displayedVertical: number } | undefined;
    const canvas = document.createElement("canvas");
    canvas.className = "plato-book-leaf-curl";
    canvas.setAttribute("aria-hidden", "true");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    function cleanup() {
      cancelAnimationFrame(frame); cancelAnimationFrame(paintFrame); frame = paintFrame = 0;
      const current = active; active = undefined;
      canvas.remove(); leaf!.removeAttribute("data-leaf-curling");
      if (current) {
        delete stage!.dataset.bookLeafCurling;
        if (current.pointer !== undefined && edge!.hasPointerCapture(current.pointer)) edge!.releasePointerCapture(current.pointer);
        current.paper.width = current.paper.height = 0;
        current.reverse.width = current.reverse.height = 0;
      }
      canvas.width = canvas.height = 0;
    }
    function draw() {
      const g = active; if (!g || reduced.matches) return;
      const { width: w, height: h } = g.rect;
      const dpr = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(2200000 / (g.stageRect.width * g.stageRect.height)));
      const width = Math.max(1, Math.round(g.stageRect.width * dpr)), height = Math.max(1, Math.round(g.stageRect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      const ctx = canvas.getContext("2d"); if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, g.stageRect.width, g.stageRect.height);
      ctx.translate(g.rect.left - g.stageRect.left, g.rect.top - g.stageRect.top);
      paintCurlBands(ctx, w, h, g.paper, g.reverse, curlBands(w, h, direction, g.anchor, g.distance, g.vertical));
      if (!canvas.isConnected) stage!.append(canvas);
      leaf!.dataset.leafCurling = "true";
      g.displayedDistance = g.distance; g.displayedVertical = g.vertical;
    }
    function finish(turned: boolean) { cleanup(); if (turned) latest.current.onTurn(); }
    function sameGeometry(g: NonNullable<typeof active>) {
      const rect = leaf!.getBoundingClientRect(), bounds = stage!.getBoundingClientRect();
      const close = (a: DOMRect, b: DOMRect) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 &&
        Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
      return close(rect, g.rect) && close(bounds, g.stageRect);
    }
    function finishAfterPaint(turned: boolean) { paintFrame = requestAnimationFrame(() => finish(turned)); }
    function animatePose(g: NonNullable<typeof active>, distance: number, vertical: number, done: () => void) {
      const initial = g.displayedDistance, initialVertical = g.displayedVertical;
      const duration = Math.max(2 * PAGE_CURL_STEP,
        1.5 * Math.abs(distance - initial) / (2 * g.rect.width * PAGE_CURL_MAX_SPEED),
        1.5 * Math.abs(vertical - initialVertical) / (g.rect.height * PAGE_CURL_MAX_VERTICAL_SPEED));
      let previous = performance.now(), elapsed = 0;
      const tick = (now: number) => {
        if (active !== g) return;
        if (!sameGeometry(g)) { cleanup(); return; }
        elapsed += Math.min(PAGE_CURL_MAX_FRAME_SECONDS, Math.max(0, (now - previous) / 1000)); previous = now;
        const t = Math.min(1, elapsed / duration), eased = t * t * (3 - 2 * t);
        g.distance = initial + (distance - initial) * eased; g.vertical = initialVertical + (vertical - initialVertical) * eased;
        draw();
        if (t < 1) frame = requestAnimationFrame(tick); else done();
      };
      frame = requestAnimationFrame(tick);
    }
    function settle(time = performance.now()) {
      const g = active; if (!g || g.released) return;
      g.released = true;
      cancelAnimationFrame(frame); frame = 0;
      if (g.pointer !== undefined && edge!.hasPointerCapture(g.pointer)) edge!.releasePointerCapture(g.pointer);
      const v = velocity(g.samples, time);
      const motion = createPageCurlMotion(g.distance, g.rect.width, v.x, g.vertical, g.rect.height, v.y);
      if (reduced.matches) { finish(pageCurlLanding(motion)); return; }
      const simulate = () => {
        let previous = performance.now(), remaining = 0;
        const tick = (now: number) => {
          if (active !== g) return;
          if (!sameGeometry(g)) { cleanup(); return; }
          remaining += Math.min(PAGE_CURL_MAX_FRAME_SECONDS, Math.max(0, (now - previous) / 1000)); previous = now;
          while (remaining >= PAGE_CURL_STEP && motion.landing === undefined) { advancePageCurlMotion(motion); remaining -= PAGE_CURL_STEP; }
          g.distance = motion.progress * 2 * g.rect.width; g.vertical = motion.vertical * g.rect.height;
          draw();
          if (motion.landing === undefined) frame = requestAnimationFrame(tick);
          else finishAfterPaint(motion.landing);
        };
        frame = requestAnimationFrame(tick);
      };
      const distance = motion.progress * 2 * g.rect.width, vertical = motion.vertical * g.rect.height;
      if (Math.abs(distance - g.displayedDistance) / (2 * g.rect.width) > PAGE_CURL_MAX_SPEED * PAGE_CURL_STEP ||
          Math.abs(vertical - g.displayedVertical) / g.rect.height > PAGE_CURL_MAX_VERTICAL_SPEED * PAGE_CURL_STEP) animatePose(g, distance, vertical, simulate);
      else simulate();
    }
    function sample(event: PointerEvent) {
      const g = active!;
      const x = (g.x - event.clientX) * direction, y = event.clientY - g.y;
      g.samples.push({ x, y, time: event.timeStamp });
      while (g.samples.length > 1 && g.samples[0].time < event.timeStamp - 100) g.samples.shift();
      g.distance = pageCurlDragDistance(x, g.rect.width); g.vertical = y;
    }
    function start(x?: number, y?: number, pointer?: number, time = performance.now()) {
      if (edge!.hidden || active || stage!.dataset.bookLeafTransfer || stage!.dataset.bookLeafCurling || stage!.dataset.pdfPageCurling || stage!.querySelector("[data-clearance-animating=true]") ||
          leaf!.getAnimations().some(animation => animation.playState === "running")) return undefined;
      const rect = leaf!.getBoundingClientRect(), stageRect = stage!.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20 || !stageRect.width || !stageRect.height) return undefined;
      const front = latest.current.texture(leaf!);
      // The reverse is the same ink seen through the paper, not another printed face.
      const back = document.createElement("canvas"); back.width = front.width; back.height = front.height;
      const backContext = back.getContext("2d");
      if (!backContext) { front.width = front.height = 0; return undefined; }
      paintBookLeafPaper(backContext, back.width, back.height, getComputedStyle(leaf!).getPropertyValue("--book-leaf-paper").trim(), back.width / rect.width);
      backContext.globalAlpha = .16;
      backContext.translate(back.width, 0); backContext.scale(-1, 1);
      backContext.drawImage(front, 0, 0);
      const paper = side === "right" ? front : back, reverse = side === "right" ? back : front;
      const g = { pointer, rect, stageRect, x: x ?? (direction === 1 ? rect.right : rect.left), y: y ?? rect.top + rect.height / 2,
        anchor: y === undefined ? rect.height / 2 : Math.min(rect.height, Math.max(0, y - rect.top)), samples: [{ x: 0, y: 0, time }],
        distance: 0, vertical: 0, paper, reverse, released: false, displayedDistance: 0, displayedVertical: 0 };
      active = g; stage!.dataset.bookLeafCurling = "true"; latest.current.onBegin();
      return g;
    }
    function down(event: PointerEvent) {
      if (event.button !== 0 || !event.isPrimary) return;
      const g = start(event.clientX, event.clientY, event.pointerId, event.timeStamp);
      if (!g) return;
      event.preventDefault(); event.stopPropagation();
      edge!.setPointerCapture(event.pointerId);
    }
    turnRef.current = () => {
      const g = start(); if (!g) return;
      g.released = true;
      if (reduced.matches) { finish(true); return; }
      animatePose(g, 2 * g.rect.width, 0, () => finishAfterPaint(true));
    };
    function move(event: PointerEvent) {
      if (active?.pointer !== event.pointerId || active.released) return;
      event.preventDefault();
      for (const item of event.getCoalescedEvents?.() ?? []) sample(item);
      sample(event);
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
    }
    function up(event: PointerEvent) {
      if (active?.pointer !== event.pointerId || active.released) return;
      // Preserve the last moving sample instead of diluting a flick with an identical release sample.
      if (event.clientX !== active.x - active.samples.at(-1)!.x * direction || event.clientY !== active.y + active.samples.at(-1)!.y) sample(event);
      event.preventDefault(); event.stopPropagation();
      settle(event.timeStamp);
    }
    function cancel(event: PointerEvent) {
      const g = active; if (!g || g.pointer !== event.pointerId || g.released) return;
      if (reduced.matches || g.displayedDistance < .5) { cleanup(); return; }
      g.released = true; cancelAnimationFrame(frame); frame = 0;
      animatePose(g, 0, 0, () => finishAfterPaint(false));
    }
    function escape(event: KeyboardEvent) { if (active && event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); cleanup(); } }
    edge.addEventListener("pointerdown", down); edge.addEventListener("pointermove", move);
    edge.addEventListener("pointerup", up); edge.addEventListener("pointercancel", cancel); edge.addEventListener("lostpointercapture", cancel);
    window.addEventListener("keydown", escape, true); window.addEventListener("blur", cleanup); window.addEventListener("resize", cleanup);
    return () => { turnRef.current = null; cleanup(); edge.removeEventListener("pointerdown", down); edge.removeEventListener("pointermove", move);
      edge.removeEventListener("pointerup", up); edge.removeEventListener("pointercancel", cancel); edge.removeEventListener("lostpointercapture", cancel);
      window.removeEventListener("keydown", escape, true); window.removeEventListener("blur", cleanup); window.removeEventListener("resize", cleanup); };
  }, [leafRef, edgeRef, stage, side]);
  return useCallback(() => turnRef.current?.(), []);
}
