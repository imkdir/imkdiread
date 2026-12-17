import { useEffectEvent, useId, useLayoutEffect, useRef, type RefObject } from "react";
import { PanelButton } from "../panel";
import "./SearchConsent.css";

type Props = {
  anchor: RefObject<HTMLInputElement | null>;
  disclosure: string;
  onApprove: () => void;
  onDismiss: () => void;
};

// The search panel still owns this dropdown. The nonmodal top layer keeps it
// clear of clipped panels and lets the body scroll on a short mobile viewport.
export function SearchConsent({ anchor, disclosure, onApprove, onDismiss }: Props) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const dismiss = useEffectEvent(onDismiss);
  function finish(action: () => void) {
    const trigger = opener.current;
    action();
    requestAnimationFrame(() => {
      const target = trigger?.isConnected && !trigger.matches(":disabled") ? trigger : anchor.current;
      target?.focus({ preventScroll: true });
    });
  }
  const escape = useEffectEvent(() => finish(onDismiss));

  useLayoutEffect(() => {
    const menu = popup.current;
    const field = anchor.current;
    if (!menu || !field) return;
    opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : field;
    const topLayer = typeof menu.showPopover === "function";
    const viewport = window.visualViewport;
    if (topLayer) menu.showPopover();
    function place() {
      if (!menu || !field || !topLayer) return;
      const rect = field.getBoundingClientRect();
      const gap = 8;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      const menuWidth = Math.min(Math.max(rect.width, 288), 380, width - 2 * gap);
      menu.style.width = `${menuWidth}px`;
      const below = top + height - Math.max(top, rect.bottom) - 2 * gap;
      const above = Math.min(top + height, rect.top) - top - 2 * gap;
      const border = menu.offsetHeight - menu.clientHeight;
      const opensAbove = below < menu.scrollHeight + border && above > below;
      const maxHeight = Math.max(0, opensAbove ? above : below);
      menu.style.maxHeight = `${maxHeight}px`;
      const edge = opensAbove ? rect.top - gap - menu.offsetHeight : rect.bottom + gap;
      menu.style.top = `${Math.max(top + gap, Math.min(edge, top + height - gap - menu.offsetHeight))}px`;
      menu.style.left = `${Math.max(left + gap, Math.min(rect.left, left + width - gap - menuWidth))}px`;
    }
    place();
    heading.current?.focus({ preventScroll: true });
    const size = typeof ResizeObserver === "function" ? new ResizeObserver(place) : undefined;
    size?.observe(field);
    function outside(event: Event) {
      if (!(event.target instanceof Node) || menu?.contains(event.target) || opener.current?.contains(event.target)) return;
      dismiss();
    }
    function keydown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      escape();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", keydown, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", keydown, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
      size?.disconnect();
      if (topLayer && menu.isConnected) menu.hidePopover();
    };
  }, [anchor]);

  return <div ref={popup} popover="manual" className="search-consent" role="dialog" aria-labelledby={id} aria-describedby={`${id}-disclosure`}>
    <h3 id={id} ref={heading} tabIndex={-1}>Search with Gemini?</h3>
    <p id={`${id}-disclosure`}>{disclosure}</p>
    <div className="search-consent__actions">
      <PanelButton variant="text" onClick={() => finish(onDismiss)}>Cancel</PanelButton>
      <PanelButton variant="bordered" tone="accent" onClick={() => finish(onApprove)}>Search with Gemini</PanelButton>
    </div>
  </div>;
}
