import { useLayoutEffect, type RefObject } from "react";
import "./ElasticMedia.css";

export function useElasticMedia(ref: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useLayoutEffect(() => {
    const media = ref.current;
    const scroller = media?.parentElement;
    if (!enabled || !media || !scroller) return;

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
  }, [enabled, ref]);
}
