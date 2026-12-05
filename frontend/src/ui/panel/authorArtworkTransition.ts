/** A short-lived, explicit author-navigation intent. No global search result
 * is guessed from a book. The destination owns the final artwork and bio. */
export type AuthorArtworkIntent = {
  name: string; avatar: string; bio: string;
  imageFrame?: DOMRect; bioFrame?: DOMRect;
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

export function animateAuthorArtwork(source: AuthorArtworkIntent, image: HTMLImageElement, bio: HTMLElement | null) {
  if (!source.imageFrame || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const overlay = document.createElement("div");
  Object.assign(overlay.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "2147483000" });
  overlay.setAttribute("aria-hidden", "true");
  const flying = image.cloneNode(false) as HTMLImageElement;
  Object.assign(flying.style, { position: "fixed", objectFit: "cover", objectPosition: "center top", margin: "0" });
  overlay.append(flying);
  const originalImageVisibility = image.style.visibility;
  const originalBioVisibility = bio?.style.visibility;
  image.style.visibility = "hidden";
  if (bio && source.bioFrame) bio.style.visibility = "hidden";
  const movingBio = bio && source.bioFrame ? bio.cloneNode(true) as HTMLElement : null;
  if (movingBio) {
    Object.assign(movingBio.style, { position: "fixed", inset: "auto", margin: "0", color: getComputedStyle(bio!).color, font: getComputedStyle(bio!).font, overflow: "hidden" });
    overlay.append(movingBio);
  }
  const labels = source.labels?.map(({element, frame}) => {
    Object.assign(element.style, { position: "fixed", margin: "0", inset: "auto", left: `${frame.left}px`, top: `${frame.top}px`, width: `${frame.width}px`, height: `${frame.height}px` });
    overlay.append(element); return element;
  }) ?? [];
  document.body.append(overlay);
  let animationFrame = 0, disposed = false;
  const start = performance.now();
  function place(element: HTMLElement, from: DOMRect, to: DOMRect, t: number) {
    for (const key of ["left", "top", "width", "height"] as const) element.style[key] = `${from[key] + (to[key] - from[key]) * t}px`;
  }
  const cleanup = () => {
    if (disposed) return; disposed = true; cancelAnimationFrame(animationFrame);
    image.style.visibility = originalImageVisibility;
    if (bio) bio.style.visibility = originalBioVisibility ?? "";
    overlay.remove();
  };
  const tick = (now: number) => {
    if (!image.isConnected || !image.closest(".plato-slide-panel:not(.is-closed)") && image.closest(".plato-slide-panel")) return cleanup();
    const progress = Math.min(1, (now - start) / 440);
    const eased = 1 - (1 - progress) ** 3;
    place(flying, source.imageFrame!, image.getBoundingClientRect(), eased);
    if (movingBio && bio && source.bioFrame) place(movingBio, source.bioFrame, bio.getBoundingClientRect(), eased);
    labels.forEach(label => { label.style.opacity = String(1 - eased); });
    if (progress >= 1) cleanup(); else animationFrame = requestAnimationFrame(tick);
  };
  tick(start);
  return cleanup;
}
