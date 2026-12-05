import type { QuotePreviewKind } from "../services/quoteConversationService";

export type QuoteShareDestination = (share: { quoteId: number; kind: QuotePreviewKind; signal: AbortSignal }) => Promise<HTMLImageElement | null>;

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

export async function flyQuotePreview(dialog: HTMLDialogElement, card: HTMLElement, source: HTMLImageElement, target: HTMLImageElement, signal: AbortSignal) {
  if (signal.aborted || !target.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches || !source.animate) return;
  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  if (!from.width || !from.height || !to.width || !to.height) return;
  const flight = source.cloneNode(false) as HTMLImageElement;
  flight.className = "quote-share-preview__flight";
  flight.alt = "";
  flight.setAttribute("aria-hidden", "true");
  Object.assign(flight.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  const previousVisibility = target.style.visibility;
  dialog.append(flight);
  dialog.dataset.transferring = "true";
  card.style.visibility = "hidden";
  target.style.visibility = "hidden";
  const motion = new AbortController();
  const cancel = () => motion.abort();
  signal.addEventListener("abort", cancel, { once: true });
  window.addEventListener("resize", cancel);
  window.addEventListener("scroll", cancel, true);
  try {
    await playShareAnimation(flight, [
      { transform: "translate(0, 0) scale(1)", borderRadius: "0px" },
      { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`, borderRadius: "6px" },
    ], { duration: 440, easing: "cubic-bezier(.22,.8,.24,1)", fill: "forwards" }, motion.signal);
  } finally {
    signal.removeEventListener("abort", cancel);
    window.removeEventListener("resize", cancel);
    window.removeEventListener("scroll", cancel, true);
    target.style.visibility = previousVisibility;
    flight.remove();
    card.style.visibility = "";
    delete dialog.dataset.transferring;
  }
}
