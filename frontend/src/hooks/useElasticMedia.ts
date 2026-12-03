import { useEffect, type RefObject } from "react";
import "./ElasticMedia.css";

export function useElasticMedia(ref: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    const media = ref.current;
    const scroller = media?.parentElement;
    if (!enabled || !media || !scroller) return;

    let lastOffset = 0;
    const syncScroll = () => {
      const offset = Math.max(0, -scroller.scrollTop);
      if (offset === lastOffset) return;
      lastOffset = offset;
      media.style.setProperty("--elastic-media-lift", offset + "px");
      media.style.setProperty("--elastic-media-scale", String(1 + offset / Math.max(1, media.offsetHeight)));
      media.toggleAttribute("data-stretching", offset > 0);
    };

    scroller.addEventListener("scroll", syncScroll, { passive: true });
    scroller.addEventListener("scrollend", syncScroll);
    return () => {
      scroller.removeEventListener("scroll", syncScroll);
      scroller.removeEventListener("scrollend", syncScroll);
      media.style.removeProperty("--elastic-media-lift");
      media.style.removeProperty("--elastic-media-scale");
      media.removeAttribute("data-stretching");
    };
  }, [enabled, ref]);
}
