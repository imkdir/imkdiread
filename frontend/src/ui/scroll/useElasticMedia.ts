import { useLayoutEffect, type RefObject } from "react";
import "./ElasticMedia.css";

/** Touch pull owned by the artwork, without native scroll-layer displacement. */
function bindContainedTouchPull(media: HTMLDivElement, scroller: HTMLElement) {
  let start: { id: number; x: number; y: number } | undefined;
  let claimed = false;
  let lastOffset = 0;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const paint = (offset: number) => {
    if (offset === lastOffset) return;
    lastOffset = offset;
    media.style.setProperty("--elastic-media-pull", `${offset}px`);
    media.style.setProperty("--elastic-media-scale", String(1 + offset / Math.max(1, media.offsetHeight)));
    media.toggleAttribute("data-stretching", offset > 0);
  };
  const reset = () => { start = undefined; claimed = false; paint(0); };
  const onStart = (event: TouchEvent) => {
    reset();
    if (event.touches.length !== 1 || scroller.scrollTop > 0.5 || reducedMotion.matches) return;
    const touch = event.touches[0];
    start = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
  };
  const onMove = (event: TouchEvent) => {
    if (!start) return;
    if (event.touches.length !== 1 || reducedMotion.matches) { reset(); return; }
    const touch = event.touches[0];
    if (touch.identifier !== start.id) { reset(); return; }
    const dy = touch.clientY - start.y;
    const dx = touch.clientX - start.x;
    if (!claimed) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
      if (dy <= Math.abs(dx) || scroller.scrollTop > 0.5 || !event.cancelable) { reset(); return; }
      claimed = true;
    }
    if (!event.cancelable) { reset(); return; }
    event.preventDefault();
    // Increasing resistance makes large pulls progressively harder, while
    // keeping the artwork and its bottom controls on the same moving edge.
    const distance = Math.max(0, dy - 4);
    const limit = Math.min(160, media.offsetHeight * 0.45);
    paint(limit > 0 ? limit * (1 - Math.exp(-distance / (limit * 1.5))) : 0);
  };
  scroller.setAttribute("data-contained-pull", "");
  scroller.addEventListener("touchstart", onStart, { passive: true });
  scroller.addEventListener("touchmove", onMove, { passive: false });
  scroller.addEventListener("touchend", reset, { passive: true });
  scroller.addEventListener("touchcancel", reset, { passive: true });
  return () => {
    scroller.removeEventListener("touchstart", onStart);
    scroller.removeEventListener("touchmove", onMove);
    scroller.removeEventListener("touchend", reset);
    scroller.removeEventListener("touchcancel", reset);
    scroller.removeAttribute("data-contained-pull");
    media.style.removeProperty("--elastic-media-pull");
    media.style.removeProperty("--elastic-media-scale");
    media.removeAttribute("data-stretching");
  };
}

export function useElasticMedia(ref: RefObject<HTMLDivElement | null>, enabled: boolean, { containedTouchPull = false } = {}) {
  useLayoutEffect(() => {
    const media = ref.current;
    const scroller = media?.parentElement;
    if (!enabled || !media || !scroller) return;
    if (containedTouchPull && navigator.maxTouchPoints > 0) return bindContainedTouchPull(media, scroller);

    let lastOffset = 0;
    let userGesture = false;
    const admitGesture = () => { userGesture = true; };
    const syncScroll = () => {
      // WebKit can report a negative scrollTop during overlay admission or
      // inset changes. Stretch only after a real scrolling gesture.
      const offset = userGesture ? Math.max(0, -scroller.scrollTop) : 0;
      if (offset === lastOffset) return;
      lastOffset = offset;
      media.style.setProperty("--elastic-media-lift", offset + "px");
      media.style.setProperty("--elastic-media-scale", String(1 + offset / Math.max(1, media.offsetHeight)));
      media.toggleAttribute("data-stretching", offset > 0);
    };

    scroller.addEventListener("wheel", admitGesture, { passive: true });
    scroller.addEventListener("touchstart", admitGesture, { passive: true });
    scroller.addEventListener("scroll", syncScroll, { passive: true });
    scroller.addEventListener("scrollend", syncScroll);
    return () => {
      scroller.removeEventListener("wheel", admitGesture);
      scroller.removeEventListener("touchstart", admitGesture);
      scroller.removeEventListener("scroll", syncScroll);
      scroller.removeEventListener("scrollend", syncScroll);
      media.style.removeProperty("--elastic-media-lift");
      media.style.removeProperty("--elastic-media-scale");
      media.removeAttribute("data-stretching");
    };
  }, [enabled, ref, containedTouchPull]);
}
