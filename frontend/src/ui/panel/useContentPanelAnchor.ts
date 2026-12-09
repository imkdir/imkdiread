import { useLayoutEffect, type RefObject } from "react";

/** A content-height surface keeps the shared rail host, but aligns its visible
 * track to its actual handle. Local contact never changes rail-wide spacing. */
export function useContentPanelAnchor(ref: RefObject<HTMLDivElement | null>, enabled: boolean, open: boolean) {
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host || !enabled) return;
    const handle = host.querySelector<HTMLElement>(":scope > .plato-bookmark");
    const track = host.querySelector<HTMLElement>(":scope > .plato-slide-panel__track");
    const content = track?.querySelector<HTMLElement>(":scope > .plato-slide-panel__content");
    if (!handle || !track || !content) return;
    let frame = 0;
    const set = (name: string, value: number) => {
      const pixels = `${Math.round(value * 100) / 100}px`;
      if (host.style.getPropertyValue(name) !== pixels) host.style.setProperty(name, pixels);
    };
    function schedule() { if (!frame) frame = requestAnimationFrame(measure); }
    function measure() {
      frame = 0;
      if (!host || !handle || !track || !content) return;
      const height = host.clientHeight;
      const handleHeight = handle.offsetHeight;
      set("--panel-content-handle-height", handleHeight);
      const targetHeight = Math.min(height, Math.max(handleHeight, content.offsetHeight));
      set("--panel-content-target-height", targetHeight);
      const top = Math.max(0, Math.min(height - targetHeight, handle.offsetTop + (handleHeight - targetHeight) / 2));
      set("--panel-content-offset", top);
      const trackHeight = track.offsetHeight;
      set("--panel-content-track-height", trackHeight);
      set("--panel-content-painted-offset", track.offsetTop);
      const trackRect = track.getBoundingClientRect(), rect = content.getBoundingClientRect(), handleRect = handle.getBoundingClientRect();
      const hostRect = host.getBoundingClientRect();
      const reveal = Math.max(0, Math.min(trackRect.width, trackRect.right - rect.left));
      set("--panel-content-strip-start", trackRect.right - hostRect.left - reveal);
      set("--panel-content-strip-end", hostRect.right - handleRect.right);
      host.toggleAttribute("data-content-strip-visible", reveal > .5);
      const joined = open && Math.abs(rect.right - trackRect.right) <= 1 &&
        handleRect.top >= trackRect.top - 1 && handleRect.bottom <= trackRect.bottom + 1;
      set("--panel-content-join-top", Math.max(0, handleRect.top - trackRect.top - 12));
      set("--panel-content-join-bottom", Math.max(0, trackRect.bottom - handleRect.bottom - 12));
      host.toggleAttribute("data-content-joined", joined);
      if ([host, handle, track, content].some(node => node.getAnimations().some(animation => animation.pending || animation.playState === "running"))) schedule();
    }
    const observer = new ResizeObserver(schedule);
    for (const node of [host, handle, track, content]) observer.observe(node);
    host.addEventListener("transitionrun", schedule);
    host.addEventListener("transitionend", schedule);
    host.addEventListener("transitioncancel", schedule);
    measure();
    host.setAttribute("data-content-measured", "");
    schedule();
    return () => {
      observer.disconnect(); cancelAnimationFrame(frame);
      host.removeEventListener("transitionrun", schedule);
      host.removeEventListener("transitionend", schedule);
      host.removeEventListener("transitioncancel", schedule);
      host.removeAttribute("data-content-joined");
      host.removeAttribute("data-content-strip-visible");
    };
  }, [ref, enabled, open]);
}
