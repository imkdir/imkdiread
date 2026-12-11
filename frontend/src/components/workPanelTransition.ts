import { registerPanelHandoff } from "../ui/panel";
import { panelMotionDuration } from "../ui/panel/panelMotionDuration";

/** Route-spanning Search → Work Info presentation handoff. The live panels
 * remain the navigation owners; temporary, inert DOM is only presentation. */
type Handoff = {
  workId: string;
  source: HTMLElement;
  snapshot: HTMLElement;
  sourceFrame: DOMRect;
  cover?: { frame: DOMRect; copy: HTMLImageElement; flight: HTMLImageElement; objectPosition: string; radius: string; naturalWidth: number; naturalHeight: number };
  run?: symbol;
  destination?: HTMLElement;
  target?: Element;
  animations: Animation[];
  flight?: HTMLImageElement;
  timer: number;
  frame: number;
};
let pending: Handoff | undefined;

export function hasWorkPanelHandoff(workId: string) { return pending?.workId === workId; }

function dispose(value: Handoff) {
  if (pending !== value) return;
  pending = undefined;
  cancelAnimationFrame(value.frame);
  clearTimeout(value.timer);
  window.removeEventListener("resize", cancelWorkPanelHandoff);
  // The real destination becomes visible before its moving copy is removed.
  value.target?.removeAttribute("data-work-cover-flight");
  value.destination?.removeAttribute("data-work-handoff");
  value.source.removeAttribute("data-work-handoff");
  value.animations.forEach(animation => animation.cancel());
  value.flight?.remove();
  value.snapshot.remove();
}

export function cancelWorkPanelHandoff() { if (pending) dispose(pending); }

export function retainWorkPanelHandoff(workId: string | null) {
  if (pending && pending.workId !== workId) cancelWorkPanelHandoff();
}

export function cancelWorkPanelHandoffForBookmark(node: HTMLElement) {
  if (pending && node.dataset.workHandoff !== "incoming" && node !== pending.destination) cancelWorkPanelHandoff();
}

/** Capture only a visible Search bookmark. Floating Search, keyboard modifier
 * clicks and reduced-motion navigation use ordinary routing. */
export function prepareWorkPanelHandoff(workId: string, link: HTMLElement) {
  cancelWorkPanelHandoff();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !Element.prototype.animate) return;
  const source = link.closest<HTMLElement>(".plato-slide-panel--search:not(.is-closed)");
  const track = source?.querySelector<HTMLElement>(":scope > .plato-slide-panel__track");
  if (!source || !track || !source.parentElement) return;
  const sourceFrame = track.getBoundingClientRect();
  if (!sourceFrame.width || !sourceFrame.height) return;
  const snapshot = source.cloneNode(false) as HTMLElement;
  const copyTrack = track.cloneNode(true) as HTMLElement;
  snapshot.append(copyTrack);
  snapshot.classList.add("plato-work-handoff-snapshot");
  snapshot.removeAttribute("data-bookmark-switch");
  snapshot.removeAttribute("data-animate-width");
  snapshot.removeAttribute("data-bookmark-width-flight");
  // A Search result can be selected during a bookmark width flight. Freeze
  // the actual content width as well as the clipping frame in its inert copy.
  const content = track.querySelector<HTMLElement>(":scope > .plato-slide-panel__content");
  const copyContent = copyTrack.querySelector<HTMLElement>(":scope > .plato-slide-panel__content");
  if (content && copyContent) copyContent.style.width = `${content.getBoundingClientRect().width}px`;
  snapshot.removeAttribute("id");
  snapshot.setAttribute("aria-hidden", "true");
  snapshot.inert = true;
  Object.assign(snapshot.style, { inset: "auto", left: `${sourceFrame.left}px`, top: `${sourceFrame.top}px`, width: `${sourceFrame.width}px`, height: `${sourceFrame.height}px`, maxInlineSize: "none" });
  // Match cloned artwork by DOM position before stripping IDs and freezing the scroll viewport.
  const images = Array.from(track.querySelectorAll("img"));
  const image = link.closest(".search-page__result, .catalogue-grid__item")?.querySelector<HTMLImageElement>("img.search-page__cover, img.catalogue-grid__artwork");
  const clonedImages = copyTrack.querySelectorAll("img");
  const copy = image ? clonedImages[images.indexOf(image)] : undefined;
  const frame = image?.getBoundingClientRect();
  let cover: Handoff["cover"];
  if (image && copy && image.complete && image.naturalWidth && frame && frame.width > 0 && frame.height > 0 && frame.top >= sourceFrame.top && frame.bottom <= sourceFrame.bottom) {
    const style = getComputedStyle(image);
    const flight = new Image();
    flight.className = "plato-work-handoff-flight";
    flight.alt = "";
    flight.setAttribute("aria-hidden", "true");
    let url = image.currentSrc;
    // Private image hooks can revoke their object URL when Search closes.
    // Retain a bounded local copy only for the selected already decoded image.
    if (url.startsWith("blob:")) {
      try {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (context) { context.drawImage(image, 0, 0, canvas.width, canvas.height); url = canvas.toDataURL("image/png"); }
      } catch { /* An unavailable copy falls back to the panel dissolve. */ }
    }
    flight.src = url;
    cover = { frame, copy, flight, objectPosition: style.objectPosition, radius: style.borderRadius, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight };
  }
  const originals = [track, ...track.querySelectorAll<HTMLElement>("*")];
  const copies = [copyTrack, ...copyTrack.querySelectorAll<HTMLElement>("*")];
  copyTrack.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
  images.forEach((img, index) => {
    const clone = clonedImages[index];
    if (clone && img.complete && img.naturalWidth && img.currentSrc) { clone.loading = "eager"; clone.src = img.currentSrc; clone.removeAttribute("srcset"); }
  });
  if (cover) { cover.copy.src = cover.flight.src; cover.copy.removeAttribute("srcset"); }
  source.parentElement.append(snapshot);
  originals.forEach((node, index) => {
    const clone = copies[index];
    if (!clone) return;
    if (node instanceof HTMLInputElement && clone instanceof HTMLInputElement) clone.value = node.value;
    if (node.scrollTop) clone.scrollTop = node.scrollTop;
    if (node.scrollLeft) clone.scrollLeft = node.scrollLeft;
  });
  // Freeze current layout; the actual source may close before the new reader mounts.
  source.dataset.workHandoff = "outgoing";
  const value: Handoff = { workId, source, snapshot, sourceFrame, cover, animations: [], timer: 0, frame: 0 };
  pending = value;
  value.timer = window.setTimeout(() => dispose(value), 2400);
  window.addEventListener("resize", cancelWorkPanelHandoff);
}

/** Called after the destination's layout commit. Wait briefly for the actual
 * artwork (never for PDF loading); fall back to a pure cross-dissolve. */
export function beginWorkPanelHandoff(workId: string, destination: HTMLElement) {
  const value = pending;
  if (!value || value.workId !== workId) return;
  const run = Symbol();
  value.run = run;
  value.destination = destination;
  destination.dataset.workHandoff = "incoming";
  const deadline = performance.now() + 300;
  const start = () => {
    if (value.run !== run) return;
    if (pending !== value || !destination.isConnected || destination.classList.contains("is-closed")) { dispose(value); return; }
    const track = destination.querySelector<HTMLElement>(":scope > .plato-slide-panel__track");
    if (!track) { dispose(value); return; }
    const target = track.querySelector<HTMLImageElement>("img.detail-action-cover");
    if (value.cover && (!target?.complete || !target.naturalWidth || !value.cover.flight.complete || !value.cover.flight.naturalWidth) && performance.now() < deadline) {
      value.frame = requestAnimationFrame(start); return;
    }
    const end = track.getBoundingClientRect();
    if (!end.width || !end.height) { dispose(value); return; }
    const duration = Math.max(320, panelMotionDuration(getComputedStyle(destination), "--panel-slide-duration", 320));
    clearTimeout(value.timer);
    value.timer = window.setTimeout(() => dispose(value), duration + 150);
    const timing: KeyframeAnimationOptions = { duration, easing: "cubic-bezier(.22,1,.36,1)", fill: "both" };
    const animate = (node: Element, frames: Keyframe[]) => {
      const animation = node.animate(frames, timing);
      value.animations.push(animation); return animation;
    };
    const from = value.cover?.frame;
    const to = target?.getBoundingClientRect();
    // The incoming artwork may resolve to a different edition or object URL.
    // Cross-fade to the real destination near landing rather than replacing it.
    if (value.cover && from && to && target?.complete && target.naturalWidth && value.cover.flight.complete && value.cover.flight.naturalWidth && to.width > 0 && to.height > 0) {
      const { flight, naturalWidth, naturalHeight, objectPosition, radius } = value.cover;
      // The image box may contain letterboxing. Start at the actual painted
      // object-fit: contain rectangle rather than stretching the empty space.
      const w = naturalWidth * Math.min(from.width / naturalWidth, from.height / naturalHeight);
      const h = naturalHeight * Math.min(from.width / naturalWidth, from.height / naturalHeight);
      const left = objectPosition.startsWith("0%") || objectPosition.startsWith("left") ? from.left : from.left + (from.width - w) / 2;
      const top = from.top + (from.height - h) / 2;
      Object.assign(flight.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px`, objectFit: "cover", objectPosition: "center top", borderRadius: radius });
      value.snapshot.parentElement?.append(flight);
      value.flight = flight;
      value.cover.copy.style.visibility = "hidden";
      value.target = target;
      target.setAttribute("data-work-cover-flight", "true");
      animate(flight, [{ left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px`, borderRadius: radius }, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px`, borderRadius: "0px" }]);
      // Separate opacity clock: leave the real cover visible by the last frame.
      value.animations.push(flight.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: .72 }, { opacity: 0, offset: 1 }], { ...timing, easing: "linear" }));
      value.animations.push(target.animate([{ opacity: 0, offset: 0 }, { opacity: 0, offset: .72 }, { opacity: 1, offset: 1 }], { ...timing, easing: "linear" }));
    }
    // The outgoing snapshot dissolves in place. The real incoming panel owns
    // width; both frames remain anchored at the same trailing edge.
    destination.dataset.workHandoff = "running";
    if (Math.abs(value.sourceFrame.width - end.width) > 1) {
      animate(destination, [{ width: `${value.sourceFrame.width}px` }, { width: "var(--panel-layout-width)" }]);
    }
    animate(track, [{ opacity: 0 }, { opacity: 1 }]);
    const shrink = Math.max(0, value.sourceFrame.width - end.width);
    const outgoing = animate(value.snapshot, [{ opacity: 1, clipPath: "inset(0 0 0 0)" }, { opacity: 0, clipPath: `inset(0 0 0 ${shrink}px)` }]);
    void outgoing.finished.then(() => dispose(value), () => dispose(value));
  };
  value.frame = requestAnimationFrame(start);
  return () => {
    // Strict Mode may immediately re-register the same layout effect.
    cancelAnimationFrame(value.frame);
    queueMicrotask(() => { if (pending === value && value.run === run) dispose(value); });
  };
}

registerPanelHandoff({
  has: hasWorkPanelHandoff,
  begin: beginWorkPanelHandoff,
  cancelForBookmark: cancelWorkPanelHandoffForBookmark,
});
