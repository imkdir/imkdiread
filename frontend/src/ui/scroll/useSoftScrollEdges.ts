import { useLayoutEffect, type RefObject } from "react";
import "./softScrollEdges.css";

const edgeFadeDistance = 24;
const edgeExtension = 20;

export type EdgeSelectors = { body: string; top?: string; bottom?: string; bareEdges?: boolean; externalMetrics?: boolean };

// The owning surface, not the scrolling child, paints the stationary edges.
// Observe the actual scroll viewport, including replacements and streaming
// content. No React renders or layout changes are needed on scroll.
export function useSoftScrollEdges(ref: RefObject<HTMLElement | null>, selectors: EdgeSelectors, ownerKind?: string) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const owner = element;
    let body: HTMLElement | null = null;
    let frame = 0;
    let structureDirty = true;
    let top: HTMLElement | null = null;
    let bottom: HTMLElement | null = null;
    const observed = new Set<Element>();
    const child = (selector?: string) => selector ? owner.querySelector<HTMLElement>(`:scope > ${selector}`) : null;
    const setProperty = (name: string, value: string) => {
      if (owner.style.getPropertyValue(name) !== value) owner.style.setProperty(name, value);
    };
    const resize = new ResizeObserver(schedule);

    function syncObservers(next: HTMLElement | null, top: HTMLElement | null, bottom: HTMLElement | null) {
      if (next !== body) {
        body?.removeEventListener("scroll", schedule);
        body = next;
        body?.addEventListener("scroll", schedule, { passive: true });
      }
      const desired = new Set<Element>([owner]);
      if (body) {
        desired.add(body);
        for (const node of Array.from(body.children)) desired.add(node);
      }
      if (top) desired.add(top);
      if (bottom) desired.add(bottom);
      for (const node of observed) if (!desired.has(node)) { resize.unobserve(node); observed.delete(node); }
      for (const node of desired) if (!observed.has(node)) { resize.observe(node); observed.add(node); }
    }

    function update() {
      frame = 0;
      if (structureDirty) {
        structureDirty = false;
        const next = child(selectors.body);
        top = child(selectors.top);
        bottom = child(selectors.bottom);
        syncObservers(next, top, bottom);
        contentMutation.disconnect();
        if (body) contentMutation.observe(body, { childList: true, attributes: true, attributeFilter: ["hidden", "aria-hidden", "data-scroll-before", "data-scroll-after"] });
        for (const chrome of [top, bottom]) if (chrome) contentMutation.observe(chrome, { attributes: true, attributeFilter: ["hidden", "data-visibility"] });
      }
      // Only overlay layouts have content scrolling under their chrome.
      // A portaled sidebar header supplies its own fixed top clearance.
      // A surface that scrolls as a unit (e.g. sign-in) has no pinned edge.
      const externalTop = Math.max(0, parseFloat(getComputedStyle(owner).getPropertyValue("--soft-edge-external-top")) || 0);
      const active = Boolean(body && !body.hidden && (externalTop > 0 || getComputedStyle(body).position === "absolute") && body.getAttribute("aria-hidden") !== "true");
      owner.toggleAttribute("data-soft-scroll-edges", active);
      const external = selectors.externalMetrics && body?.hasAttribute("data-scroll-before");
      const scrollTop = active && body ? Math.max(0, external ? Number(body.dataset.scrollBefore) || 0 : body.scrollTop) : 0;
      const remaining = active && body ? Math.max(0, external ? Number(body.dataset.scrollAfter) || 0 : body.scrollHeight - body.clientHeight - scrollTop) : 0;
      for (const [edge, chrome, distance] of [["top", top, scrollTop], ["bottom", bottom, remaining]] as const) {
        const chromeHeight = chrome && !chrome.hidden ? chrome.offsetHeight : edge === "top" ? externalTop : 0;
        const height = (chromeHeight > 0 || selectors.bareEdges) ? Math.min(chromeHeight + edgeExtension, (body?.clientHeight ?? 0) * 0.48) : 0;
        const opacity = height > 0 ? Math.min(1, distance / edgeFadeDistance) : 0;
        owner.toggleAttribute(`data-soft-edge-${edge}`, opacity > 0.01);
        setProperty(`--soft-edge-${edge}-height`, `${height}px`);
        setProperty(`--soft-edge-${edge}-opacity`, String(opacity));
      }
    }

    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }

    function structureChanged() {
      structureDirty = true;
      schedule();
    }
    const mutation = new MutationObserver(structureChanged);
    const contentMutation = new MutationObserver(records => {
      if (records.every(record => record.type === "attributes" && (record.attributeName === "data-scroll-before" || record.attributeName === "data-scroll-after"))) schedule();
      else structureChanged();
    });
    mutation.observe(owner, { childList: true });
    owner.addEventListener("load", schedule, true);
    update();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      body?.removeEventListener("scroll", schedule);
      owner.removeEventListener("load", schedule, true);
      mutation.disconnect();
      contentMutation.disconnect();
      resize.disconnect();
      owner.removeAttribute("data-soft-scroll-edges");
      for (const edge of ["top", "bottom"]) {
        owner.removeAttribute(`data-soft-edge-${edge}`);
        owner.style.removeProperty(`--soft-edge-${edge}-height`);
        owner.style.removeProperty(`--soft-edge-${edge}-opacity`);
      }
    };
  }, [ref, selectors, ownerKind]);
}
