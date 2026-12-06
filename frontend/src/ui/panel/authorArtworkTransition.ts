import { bookmarkWidthAnimation } from "./Bookmark";

/** A short-lived, explicit author-navigation intent. No global search result
 * is guessed from a book. The destination owns the final artwork and bio. */
export type AuthorArtworkIntent = {
  name: string; avatar: string; bio: string;
  imageFrame?: DOMRect;
  labels?: { element: HTMLElement; frame: DOMRect }[];
  created: number;
};
let intent: AuthorArtworkIntent | undefined;
export function prepareAuthorArtwork(value: Omit<AuthorArtworkIntent, "created">) {
  intent = { ...value, created: performance.now() };
}
export function peekAuthorArtwork(query: string) {
  return intent && performance.now() - intent.created < 1800 && intent.name.trim().toLocaleLowerCase() === query.trim().toLocaleLowerCase() ? intent : undefined;
}
export function consumeAuthorArtwork(value: AuthorArtworkIntent) { if (intent === value) intent = undefined; }

/** The portrait is the real destination artwork, sized by the bookmark's
 * own width animation. Only outgoing text needs a temporary overlay. */
export function animateAuthorArtwork(source: AuthorArtworkIntent, image: HTMLImageElement) {
  const layout = image.closest<HTMLElement>(".search-page");
  const panel = image.closest<HTMLElement>(".plato-slide-panel");
  if (!layout || !source.imageFrame || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  layout.dataset.authorTransition = "true";
  layout.style.setProperty("--author-transition-bio-opacity", "0");
  const overlay = document.createElement("div");
  Object.assign(overlay.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "2147483000" });
  overlay.setAttribute("aria-hidden", "true");
  overlay.inert = true;
  const labels = source.labels?.map(({ element, frame }) => {
    Object.assign(element.style, { position: "fixed", margin: "0", inset: "auto", left: `${frame.left}px`, top: `${frame.top}px`, width: `${frame.width}px`, height: `${frame.height}px`, overflow: "hidden" });
    overlay.append(element); return element;
  }) ?? [];
  document.body.append(overlay);
  let animationFrame = 0, disposed = false;
  let flight: Animation | undefined;
  const start = performance.now();
  const cleanup = () => {
    if (disposed) return;
    disposed = true; cancelAnimationFrame(animationFrame);
    delete layout.dataset.authorTransition;
    layout.style.removeProperty("--author-transition-bio-opacity");
    overlay.remove();
  };
  const tick = (now: number) => {
    if (!image.isConnected || panel?.classList.contains("is-closed")) return cleanup();
    // The parent bookmark layout effect may run after this child's effect.
    // Read its animation on the first paint, then use its actual clock.
    flight ??= panel ? bookmarkWidthAnimation(panel) : undefined;
    if (flight?.playState === "idle") return cleanup();
    const duration = flight?.effect?.getTiming().duration;
    const progress = flight && typeof duration === "number" && duration > 0
      ? Math.min(1, Math.max(0, Number(flight.currentTime ?? 0) / duration))
      : Math.min(1, (now - start) / 200);
    labels.forEach(label => { label.style.opacity = String(Math.max(0, 1 - progress / .28)); });
    layout.style.setProperty("--author-transition-bio-opacity", String(Math.max(0, Math.min(1, (progress - .68) / .32))));
    if (progress >= 1 || (flight?.playState === "finished")) cleanup();
    else animationFrame = requestAnimationFrame(tick);
  };
  animationFrame = requestAnimationFrame(tick);
  return cleanup;
}
