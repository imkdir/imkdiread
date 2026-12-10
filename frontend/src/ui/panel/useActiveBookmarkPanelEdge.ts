import { useLayoutEffect, useState } from "react";
import { getActiveBookmarkPanel, subscribeActiveBookmarkPanel } from "./bookmarkTransition";

const OPEN_PANEL_SELECTOR =
  '.plato-slide-panel:not(.is-closed, .plato-work-handoff-snapshot, [data-bookmark-switch="outgoing"], [data-work-handoff="outgoing"], [data-panel-transfer])';

function resolveActivePanel(): HTMLElement | null {
  const overlapping = getActiveBookmarkPanel({ overlappingOnly: true });
  if (overlapping && !overlapping.classList.contains("is-closed") && !overlapping.dataset.panelTransfer) {
    return overlapping;
  }
  if (getActiveBookmarkPanel()) {
    return null;
  }
  return document.querySelector<HTMLElement>(OPEN_PANEL_SELECTOR);
}

function measurePanelLeftEdge(panel: HTMLElement | null): number | null {
  if (!panel || !panel.isConnected || panel.classList.contains("is-closed") || panel.dataset.panelTransfer) return null;
  const rect = panel.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const targetWidth = Number(panel.dataset.bookmarkTargetWidth);
  if (panel.dataset.bookmarkWidthFlight === "true" && Number.isFinite(targetWidth) && targetWidth > 0) {
    return rect.right - targetWidth;
  }
  return rect.left;
}

/** Reports the active floating bookmark panel's destination left edge in viewport
 * pixels, or null when no bookmark panel is open. */
export function useActiveBookmarkPanelEdge(enabled: boolean, releasedPanelId?: string): number | null {
  const [measurement, setMeasurement] = useState<{ edge: number | null; panelId?: string }>({ edge: null });

  useLayoutEffect(() => {
    if (!enabled) return;

    let observedPanel: HTMLElement | null = null;
    const updateEdge = () => {
      const panel = resolveActivePanel();
      const next = measurePanelLeftEdge(panel);
      const panelId = panel?.querySelector<HTMLElement>(":scope > .plato-slide-panel__track > .plato-slide-panel__content")?.id;
      setMeasurement(previous => {
        const sameEdge = next === null || previous.edge === null ? next === previous.edge : Math.round(next) === Math.round(previous.edge);
        return sameEdge && panelId === previous.panelId ? previous : { edge: next, panelId };
      });
    };

    const resizeObserver = new ResizeObserver(() => {
      if (observedPanel?.dataset.bookmarkWidthFlight === "true") return;
      updateEdge();
    });

    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === observedPanel && event.propertyName === "width") {
        updateEdge();
      }
    };

    const bindPanel = () => {
      const nextPanel = resolveActivePanel();
      if (nextPanel !== observedPanel) {
        if (observedPanel) {
          resizeObserver.unobserve(observedPanel);
          observedPanel.removeEventListener("transitionend", onTransitionEnd);
        }
        observedPanel = nextPanel;
        if (observedPanel) {
          resizeObserver.observe(observedPanel);
          observedPanel.addEventListener("transitionend", onTransitionEnd);
        }
      }
      updateEdge();
    };

    bindPanel();
    const unsubscribe = subscribeActiveBookmarkPanel(bindPanel);
    window.addEventListener("resize", updateEdge);
    return () => {
      unsubscribe();
      resizeObserver.disconnect();
      if (observedPanel) observedPanel.removeEventListener("transitionend", onTransitionEnd);
      window.removeEventListener("resize", updateEdge);
    };
  }, [enabled, releasedPanelId]);

  return enabled && (!releasedPanelId || measurement.panelId !== releasedPanelId) ? measurement.edge : null;
}
