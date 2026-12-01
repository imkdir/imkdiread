import { useLayoutEffect, useRef } from "react";

export function useReaderSlideTiming<T extends HTMLElement>() {
  const panelRef = useRef<T>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    const updateDuration = () => {
      const duration = Math.min(560, Math.max(220, 185 + panel.offsetWidth * 0.35));
      panel.style.setProperty("--reader-slide-duration", `${Math.round(duration)}ms`);
    };

    const observer = new ResizeObserver(updateDuration);
    observer.observe(panel);
    updateDuration();
    return () => observer.disconnect();
  }, []);

  return panelRef;
}
