import type { QuotePreviewKind } from "../services/quoteConversationService";

export type QuoteShareTarget = { image: HTMLImageElement; release: () => void };
export type QuoteShareDestination = (share: { quoteId: number; kind: QuotePreviewKind; signal: AbortSignal }) => Promise<QuoteShareTarget | null>;

// Wait for the real cached image and the panel's slide/scroll layout to settle.
export async function findQuotePreview(panel: HTMLElement, quoteId: number, signal: AbortSignal) {
  const deadline = performance.now() + 2200;
  let previous: DOMRect | undefined;
  let stable = 0;
  let scrolled = false;
  let imageScrolled = false;
  while (!signal.aborted && panel.isConnected && performance.now() < deadline) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (signal.aborted) break;
    const row = panel.querySelector<HTMLElement>(`[data-quote-id="${quoteId}"]`);
    if (!row || panel.inert) continue;
    if (!scrolled) {
      row.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      scrolled = true;
    }
    const image = row.querySelector<HTMLImageElement>(".reader-quotes__preview");
    if (!image?.complete || !image.naturalWidth) continue;
    if (!imageScrolled) {
      row.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      imageScrolled = true;
    }
    const rect = image.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (previous && Math.abs(previous.x - rect.x) < .5 && Math.abs(previous.y - rect.y) < .5 &&
      Math.abs(previous.width - rect.width) < .5 && Math.abs(previous.height - rect.height) < .5) stable++;
    else stable = 0;
    previous = rect;
    if (stable >= 3 && rect.right <= innerWidth + 1 && rect.left >= -1 && rect.bottom > 0 && rect.top < innerHeight) return image;
  }
  return null;
}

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
