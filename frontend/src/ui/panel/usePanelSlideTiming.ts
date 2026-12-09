import { useLayoutEffect, useRef } from "react";

export function usePanelSlideTiming<T extends HTMLElement>() {
  const panelRef = useRef<T>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    const updateDuration = (width: number) => {
      const duration = Math.min(560, Math.max(220, 185 + width * 0.35));
      const value = `${Math.round(duration)}ms`;
      if (panel.style.getPropertyValue("--panel-slide-duration") !== value) {
        panel.style.setProperty("--panel-slide-duration", value);
      }
    };

    const observer = new ResizeObserver(([entry]) => {
      updateDuration(entry?.borderBoxSize?.[0]?.inlineSize ?? panel.offsetWidth);
    });
    observer.observe(panel);
    updateDuration(panel.offsetWidth);
    return () => observer.disconnect();
  }, []);

  return panelRef;
}
