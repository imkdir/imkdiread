export async function playShareAnimation(element: Element, frames: Keyframe[], options: KeyframeAnimationOptions, signal: AbortSignal) {
  if (signal.aborted || matchMedia("(prefers-reduced-motion: reduce)").matches || !element.animate) return;
  const animation = element.animate(frames, options);
  const cancel = () => animation.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try { await animation.finished; } catch { /* Cancellation is not a share failure. */ }
  finally { signal.removeEventListener("abort", cancel); }
}

// The caller owns visibility. This helper owns only the moving image and its
// lifetime; removing it must never restore either real element prematurely.
export async function flyQuotePreview(dialog: HTMLDialogElement, source: HTMLImageElement, target: HTMLImageElement, signal: AbortSignal, options: { reverse?: boolean; begin: () => void; land: () => void }) {
  const finishWithoutFlight = () => { if (!signal.aborted) { options.begin(); options.land(); } };
  if (signal.aborted) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !source.animate) {
    finishWithoutFlight();
    return;
  }
  // Reverse uses the dialog-owned URL, independent of the source card's cache lifetime.
  const flight = (options.reverse ? target : source).cloneNode(false) as HTMLImageElement;
  flight.className = "quote-share-preview__flight";
  flight.alt = "";
  flight.setAttribute("aria-hidden", "true");
  // Do not relinquish the real image until its moving replacement is decoded.
  try { await flight.decode(); } catch { finishWithoutFlight(); return; }
  if (signal.aborted) return;
  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const canFly = source.isConnected && target.isConnected &&
    from.width > 0 && from.height > 0 && to.width > 0 && to.height > 0 &&
    from.right > 0 && from.left < innerWidth && from.bottom > 0 && from.top < innerHeight;
  if (!canFly) { finishWithoutFlight(); return; }
  Object.assign(flight.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  dialog.append(flight);
  options.begin();
  const motion = new AbortController();
  const cancel = () => motion.abort();
  signal.addEventListener("abort", cancel, { once: true });
  window.addEventListener("resize", cancel);
  window.addEventListener("scroll", cancel, true);
  try {
    await playShareAnimation(flight, [
      { transform: "translate(0, 0) scale(1)", borderRadius: options.reverse ? "6px" : "0px" },
      { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`, borderRadius: options.reverse ? "0px" : "6px" },
    ], { duration: 440, easing: "cubic-bezier(.22,.8,.24,1)", fill: "forwards" }, motion.signal);
  } finally {
    signal.removeEventListener("abort", cancel);
    window.removeEventListener("resize", cancel);
    window.removeEventListener("scroll", cancel, true);
    // Commit destination visibility before removing the flying element.
    try { if (!signal.aborted) options.land(); }
    finally { flight.remove(); }
  }
}
