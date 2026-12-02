import { useEffect, type RefObject } from "react";
import "./ElasticMedia.css";

interface ElasticMediaOptions {
  handlePull?: boolean;
}

export function useElasticMedia(
  ref: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  { handlePull = false }: ElasticMediaOptions = {},
) {
  useEffect(() => {
    const media = ref.current;
    const scroller = media?.parentElement;
    if (!enabled || !media || !scroller) return;

    let previous = { stretch: 0, offset: 0 };
    const showStretch = (stretch: number, offset = 0) => {
      if (stretch === previous.stretch && offset === previous.offset) return;
      previous = { stretch, offset };
      media.style.setProperty("--elastic-media-lift", offset + "px");
      media.style.setProperty("--elastic-media-scale", String(1 + stretch / Math.max(1, media.offsetHeight)));
      media.toggleAttribute("data-stretching", stretch > 0);
    };

    let pullDistance = 0;
    let lastWheel = 0;
    let wheelInterval = 16;
    let previousFrame = 0;
    let frame = 0;
    let nativeUntil = 0;
    let touchPosition: { x: number; y: number } | undefined;

    const syncScroll = () => {
      const top = scroller.scrollTop;
      const offset = Math.max(0, -top);
      if (offset > 0) {
        nativeUntil = performance.now() + 80;
        pullDistance = 0;
      }
      const manual = top <= 0 ? (96 * pullDistance) / (120 + pullDistance) : 0;
      showStretch(offset || manual, offset);
    };

    const trackPull = (towardTop: number) => {
      // The browser owns scrolling. Only motion past the top drives the fallback.
      const excess = towardTop - Math.max(0, scroller.scrollTop);
      pullDistance = excess > 0 && scroller.scrollTop >= 0 && performance.now() >= nativeUntil
        ? pullDistance + excess : 0;
      syncScroll();
    };

    const decayWheel = (now: number) => {
      const elapsed = now - previousFrame;
      previousFrame = now;
      if (now - lastWheel > wheelInterval * 2) {
        pullDistance *= Math.exp(-elapsed / 64);
        if (pullDistance < 0.5) pullDistance = 0;
        syncScroll();
      }
      frame = pullDistance > 0 ? requestAnimationFrame(decayWheel) : 0;
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1;
      trackPull(-event.deltaY * unit);
      const now = performance.now();
      wheelInterval = Math.min(32, Math.max(8, now - lastWheel));
      lastWheel = now;
      if (pullDistance > 0 && !frame) {
        previousFrame = now;
        frame = requestAnimationFrame(decayWheel);
      }
    };

    const endTouch = () => {
      touchPosition = undefined;
      pullDistance = 0;
      syncScroll();
    };

    const onTouchStart = (event: TouchEvent) => {
      cancelAnimationFrame(frame);
      frame = 0;
      endTouch();
      if (event.touches.length === 1) {
        touchPosition = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!touchPosition || event.touches.length !== 1) return;
      const { clientX: x, clientY: y } = event.touches[0];
      const deltaY = y - touchPosition.y;
      const deltaX = x - touchPosition.x;
      touchPosition = { x, y };
      if (Math.abs(deltaY) > Math.abs(deltaX)) trackPull(deltaY);
    };

    scroller.addEventListener("scroll", syncScroll, { passive: true });
    scroller.addEventListener("scrollend", syncScroll);
    if (handlePull) {
      const options = { passive: true, capture: true };
      scroller.addEventListener("wheel", onWheel, options);
      scroller.addEventListener("touchstart", onTouchStart, options);
      scroller.addEventListener("touchmove", onTouchMove, options);
      scroller.addEventListener("touchend", endTouch, options);
      scroller.addEventListener("touchcancel", endTouch, options);
    }
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", syncScroll);
      scroller.removeEventListener("scrollend", syncScroll);
      scroller.removeEventListener("wheel", onWheel, true);
      scroller.removeEventListener("touchstart", onTouchStart, true);
      scroller.removeEventListener("touchmove", onTouchMove, true);
      scroller.removeEventListener("touchend", endTouch, true);
      scroller.removeEventListener("touchcancel", endTouch, true);
      media.style.removeProperty("--elastic-media-lift");
      media.style.removeProperty("--elastic-media-scale");
      media.removeAttribute("data-stretching");
    };
  }, [enabled, handlePull, ref]);
}
