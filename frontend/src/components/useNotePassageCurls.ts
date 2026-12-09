import { useEffect, type RefObject } from "react";

type Axis = "x" | "y";
type Curl = {
  note: HTMLButtonElement;
  mesh: HTMLElement;
  image: HTMLImageElement;
  strips: HTMLSpanElement[];
  axis: Axis;
  reverse: boolean;
  passers: Set<HTMLButtonElement>;
  amount: number;
  from: number;
  target: number;
  started: number;
};
const segments = 12;
const maximumCurls = 12;
const approach = 36;
const openDuration = 260;
const closeDuration = 460;

function overlaps(a: DOMRect, b: DOMRect, margin = 0) {
  return a.left < b.right + margin && a.right > b.left - margin &&
    a.top < b.bottom + margin && a.bottom > b.top - margin;
}

function startCurl(note: HTMLButtonElement, rect: DOMRect, passerRect: DOMRect, now: number): Curl | undefined {
  const image = note.querySelector<HTMLImageElement>(":scope > .quote-note__image");
  const mesh = note.querySelector<HTMLElement>(":scope > .quote-note__curl");
  if (!image?.complete || !image.naturalWidth || !mesh) return;
  // Lift the edge nearest the approaching lower note, hinge on the far edge.
  const x = (passerRect.left + passerRect.width / 2 - rect.left - rect.width / 2) / Math.max(1, rect.width);
  const y = (passerRect.top + passerRect.height / 2 - rect.top - rect.height / 2) / Math.max(1, rect.height);
  const axis: Axis = Math.abs(x) > Math.abs(y) ? "x" : "y";
  const reverse = (axis === "x" ? x : y) < 0;
  const strips = Array.from({ length: segments }, (_, i) => {
    const strip = document.createElement("span");
    const index = reverse ? segments - 1 - i : i;
    const position = `${index * 100 / (segments - 1)}%`;
    strip.style.backgroundImage = `url(${JSON.stringify(image.src)})`;
    strip.style.backgroundSize = axis === "x" ? `${segments * 100}% 100%` : `100% ${segments * 100}%`;
    strip.style.backgroundPosition = axis === "x" ? `${position} 0` : `0 ${position}`;
    strip.style.transformOrigin = axis === "x" ? `${reverse ? "right" : "left"} center` : `center ${reverse ? "bottom" : "top"}`;
    return strip;
  });
  mesh.replaceChildren(...strips);
  return { note, mesh, image, strips, axis, reverse, passers: new Set(), amount: 0, from: 0, target: 1, started: now };
}

function setTarget(curl: Curl, target: number, now: number) {
  if (curl.target === target) return;
  curl.from = curl.amount;
  curl.target = target;
  curl.started = now;
}

function paint(curl: Curl, now: number) {
  const duration = curl.target ? openDuration : closeDuration;
  const progress = Math.min(1, (now - curl.started) / duration);
  const easing = progress * progress * (3 - 2 * progress);
  curl.amount = curl.from + (curl.target - curl.from) * easing;
  const horizontal = curl.axis === "x";
  const length = horizontal ? curl.note.offsetWidth : curl.note.offsetHeight;
  const size = length / segments;
  const direction = curl.reverse ? -1 : 1;
  let offset = curl.reverse ? length : 0;
  let depth = 0;
  for (let i = 0; i < segments; i++) {
    const strip = curl.strips[i];
    // Integrate a curved sheet from the anchored edge. Each slice meets the
    // preceding one in 3D, instead of rotating independently around its centre.
    const t = (i + .5) / segments;
    const angle = curl.amount * 2.16 * Math.pow(t, 1.55);
    const origin = offset - (curl.reverse ? size : 0);
    strip.style.width = horizontal ? `${size}px` : "100%";
    strip.style.height = horizontal ? "100%" : `${size}px`;
    strip.style.transform = horizontal
      ? `translate3d(${origin}px,0,${depth}px) rotateY(${-direction * angle}rad)`
      : `translate3d(0,${origin}px,${depth}px) rotateX(${direction * angle}rad)`;
    strip.style.filter = `brightness(${1 - curl.amount * .19 * Math.sin(angle)})`;
    offset += direction * size * Math.cos(angle);
    depth += size * Math.sin(angle);
  }
  curl.note.setAttribute("data-note-curling", "");
  return progress < 1;
}

function retire(curl: Curl) {
  curl.note.removeAttribute("data-note-curling");
  curl.mesh.replaceChildren();
}

/** Observe real transform transitions, not every ambient drift tick. The
 * moving paper retains its destination depth; foreground papers bend out of
 * its way and stay open until all passages underneath them have settled. */
export function useNotePassageCurls(boardRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const moving = new Set<HTMLButtonElement>();
    const curls = new Map<HTMLButtonElement, Curl>();
    let frame = 0;
    function schedule() { if (!frame && !preference.matches) frame = requestAnimationFrame(update); }
    function clear() {
      cancelAnimationFrame(frame); frame = 0;
      for (const curl of curls.values()) retire(curl);
      curls.clear(); moving.clear();
    }
    function update(now: number) {
      frame = 0;
      if (!board || preference.matches) { clear(); return; }
      for (const note of moving) if (!board.contains(note)) moving.delete(note);
      for (const [note, curl] of curls) {
        if (!board.contains(note) || note.hasAttribute("data-focused") || note.hasAttribute("data-dragging") || !note.contains(curl.image)) {
          retire(curl); curls.delete(note); continue;
        }
        for (const passer of curl.passers) {
          if (!moving.has(passer) || Number(passer.style.zIndex) >= Number(note.style.zIndex)) curl.passers.delete(passer);
        }
      }
      if (moving.size) {
        const viewport = board.parentElement?.getBoundingClientRect();
        const candidates = Array.from(board.querySelectorAll<HTMLButtonElement>(".quote-note[data-floating]:not([data-focused]):not([data-dragging]):not([data-dismissed])"))
          .map(note => ({ note, rect: note.getBoundingClientRect(), layer: Number(note.style.zIndex) }));
        for (const passer of moving) {
          const rect = passer.getBoundingClientRect();
          if (viewport && !overlaps(rect, viewport, approach)) continue;
          const layer = Number(passer.style.zIndex);
          for (const candidate of candidates) {
            if (candidate.note === passer || candidate.layer <= layer || !overlaps(rect, candidate.rect, approach)) continue;
            let curl = curls.get(candidate.note);
            if (!curl && curls.size < maximumCurls) {
              curl = startCurl(candidate.note, candidate.rect, rect, now);
              if (curl) curls.set(candidate.note, curl);
            }
            curl?.passers.add(passer);
          }
        }
      }
      let settling = false;
      for (const [note, curl] of curls) {
        setTarget(curl, curl.passers.size ? 1 : 0, now);
        settling = paint(curl, now) || settling;
        if (!curl.target && curl.amount === 0) { retire(curl); curls.delete(note); }
      }
      if (moving.size || settling) schedule();
    }
    function transition(event: TransitionEvent) {
      if (event.propertyName !== "transform" || !(event.target instanceof HTMLButtonElement) || !event.target.classList.contains("quote-note")) return;
      if (event.type === "transitionrun") moving.add(event.target);
      else moving.delete(event.target);
      schedule();
    }
    function motionChanged() { if (preference.matches) clear(); }
    board.addEventListener("transitionrun", transition);
    board.addEventListener("transitionend", transition);
    board.addEventListener("transitioncancel", transition);
    preference.addEventListener("change", motionChanged);
    return () => {
      clear();
      board.removeEventListener("transitionrun", transition);
      board.removeEventListener("transitionend", transition);
      board.removeEventListener("transitioncancel", transition);
      preference.removeEventListener("change", motionChanged);
    };
  }, [boardRef]);
}
