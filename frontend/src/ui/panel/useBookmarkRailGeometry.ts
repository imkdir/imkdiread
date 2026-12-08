import { useLayoutEffect } from "react";

const hostSelector = ".plato-slide-panel, .plato-slide-anchor";
const geometrySelector = `${hostSelector}, .plato-slide-panel__track, .plato-slide-panel__content, .plato-pane-split, .plato-pane-slot, .plato-pane-shell--material, .conv-surface, .plato-panel-surface`;
const surfaceSelector = ".plato-pane-shell--material, .conv-surface, .plato-panel-surface";
const edgeTolerance = 1; // CSS pixels; allow fractional layout rounding, not a visual gap.
const owners = new WeakMap<HTMLElement, symbol>();

function visible(node: HTMLElement) {
  const style = getComputedStyle(node);
  return style.display !== "none" && style.visibility === "visible";
}

function touchesRail(rect: DOMRect, rail: DOMRect) {
  return rect.width > 0 && rect.height > 0 && Math.abs(rect.right - rail.right) <= edgeTolerance &&
    rect.top <= rail.top + edgeTolerance && rect.bottom >= rail.bottom - edgeTolerance;
}

/** Only motion that can change the trailing edge's position delays contact.
 * A right-anchored width handoff can keep its existing contact throughout. */
function moving(node: HTMLElement) {
  return node.getAnimations?.().some(animation => {
    if (!animation.pending && animation.playState !== "running") return false;
    const effect = animation.effect;
    return effect instanceof KeyframeEffect && effect.getKeyframes().some(frame =>
      ["left", "right", "insetInlineStart", "insetInlineEnd", "transform", "translate"].some(key => key in frame));
  }) ?? false;
}

/** One observer for the shared, viewport-fixed rail (including body portals).
 * No recurring frame loop when geometry is idle. Selection is an intent, not
 * evidence of arrival: only a visible, settled surface can own the join. */
export function installBookmarkRailGeometry(document: Document) {
  const root = document.documentElement;
  const win = document.defaultView!;
  const owner = Symbol();
  owners.set(root, owner);
  let frame = 0;
  let disposed = false;
  let dirty = true;
  let hosts: HTMLElement[] = [];
  let split: HTMLElement | null = null;
  let panels: { host: HTMLElement; track: HTMLElement; content: HTMLElement; surface: HTMLElement }[] = [];
  let docked: { slot: HTMLElement; surface: HTMLElement | undefined }[] = [];
  let observed = new Set<HTMLElement>();
  let attached = false;
  let attachedSlot: HTMLElement | undefined;
  // Establish a detached initial value even when replacing another layout.
  root.removeAttribute("data-bookmark-rail-attached");

  function schedule() {
    if (!disposed && !frame) frame = win.requestAnimationFrame(update);
  }
  const resize = new ResizeObserver(schedule);
  function refresh() {
    dirty = false;
    hosts = Array.from(document.querySelectorAll<HTMLElement>(hostSelector)).filter(host =>
      !host.classList.contains("plato-work-handoff-snapshot") && !!host.querySelector(":scope > .plato-bookmark"));
    split = document.querySelector<HTMLElement>(".reader-layout .plato-pane-split");
    const next = new Set<HTMLElement>(hosts);
    panels = [];
    docked = [];
    for (const host of hosts) {
      const track = host.querySelector<HTMLElement>(":scope > .plato-slide-panel__track");
      const content = track?.querySelector<HTMLElement>(":scope > .plato-slide-panel__content");
      if (track) next.add(track);
      if (content) next.add(content);
      if (track && content) {
        const surface = content.querySelector<HTMLElement>(surfaceSelector) ?? content;
        next.add(surface);
        panels.push({ host, track, content, surface });
      }
    }
    if (split) {
      next.add(split);
      const reader = split.closest<HTMLElement>("[data-reader-layout]");
      if (reader) next.add(reader);
      for (const slot of split.querySelectorAll<HTMLElement>(":scope > .plato-pane-slot")) {
        next.add(slot);
        const surface = Array.from(slot.querySelectorAll<HTMLElement>(surfaceSelector)).find(node => !node.closest(".plato-slide-panel"));
        if (surface) next.add(surface);
        docked.push({ slot, surface });
      }
    }
    for (const node of observed) if (!next.has(node)) resize.unobserve(node);
    for (const node of next) if (!observed.has(node)) resize.observe(node);
    observed = next;
    // Observe attributes only on actual geometry owners, not on thousands of
    // PDF text-layer or streaming conversation nodes.
    attributes.disconnect();
    attributes.observe(root, { attributes: true, attributeFilter: ["style"] });
    for (const node of next) attributes.observe(node, { attributes: true,
      attributeFilter: ["class", "style", "data-pane-order", "data-pane-dragging", "data-bookmark-switch", "data-bookmark-width-flight", "data-work-handoff", "data-reader-layout"] });
  }
  function update() {
    frame = 0;
    if (disposed || owners.get(root) !== owner) return;
    if (dirty) refresh();
    // Search is a stable viewport-fixed host on both Home and Reader.
    // Its right edge is independent of bookmark overlap/spacing animation.
    const reference = hosts.find(host => host.classList.contains("plato-slide-panel--search")) ?? hosts[0];
    const rail = reference?.getBoundingClientRect();
    let contact = false;
    let inFlight = false;
    let contactSlot: HTMLElement | undefined;
    if (rail && rail.height > 0) {
      for (const { host, track, content, surface } of panels) {
        if (!host.matches('.plato-slide-panel:not(.is-closed)') ||
            host.dataset.bookmarkSwitch === "outgoing" ||
            host.dataset.workHandoff === "incoming" || host.dataset.workHandoff === "outgoing") continue;
        const sliding = moving(content) || moving(host);
        inFlight ||= sliding;
        if (sliding || !visible(track) || !visible(content)) continue;
        // The content slides *inside* a fixed clipping track. Measuring the
        // track alone incorrectly reports arrival on the first opening frame.
        const rect = content.getBoundingClientRect();
        const trackRect = track.getBoundingClientRect();
        if (!touchesRail(rect, rail) && !(host.dataset.bookmarkWidthFlight || host.dataset.workHandoff === "running")) continue;
        // Width handoffs may lay out content wider than the clipping frame,
        // but its painted right edge must still coincide with the rail.
        if (visible(surface) && touchesRail(surface.getBoundingClientRect(), rail) && touchesRail(trackRect, rail)) contact = true;
      }
      if (split) {
        const slots = docked.filter(({ slot }) => !slot.classList.contains("plato-pane-slot--detached"));
        // In Double Page the full-width primary Reader is itself the
        // potential rail owner. Other modes retain the companion policy.
        // Geometry, not the saved order, decides actual contact.
        const fullWidthReader = !!split.closest('[data-reader-layout="double"]');
        if (slots.length > 1 || fullWidthReader) {
          // A drag or settle elsewhere in the split does not revoke contact.
          // The non-dragged pane can stay at the rail, or arrive in the new
          // right slot before the dragged pane is released. Check each slot's
          // own motion and presentation offset, not the split's drag state.
          inFlight ||= split.hasAttribute("data-pane-dragging");
          for (const { slot, surface } of slots) {
            const settling = moving(slot);
            inFlight ||= settling;
            // During a drag, a pane may temporarily pass the rail before its
            // layout slot has caught up. Only join at the actual destination.
            const offset = parseFloat(getComputedStyle(slot).left) || 0;
            if (settling || Math.abs(offset) > edgeTolerance) continue;
            if (surface && visible(surface) && touchesRail(surface.getBoundingClientRect(), rail)) {
              contact = true;
              contactSlot = slot;
            }
          }
        }
      }
    }
    if (contactSlot !== attachedSlot) {
      attachedSlot?.removeAttribute("data-bookmark-rail-owner");
      attachedSlot = contactSlot;
      attachedSlot?.setAttribute("data-bookmark-rail-owner", "");
    }
    if (contact !== attached) {
      attached = contact;
      root.toggleAttribute("data-bookmark-rail-attached", attached);
    }
    if (inFlight) schedule();
  }
  // Watch structural geometry only; edits and streaming text inside a pane
  // must not cause a full document rescan. Portals are included intentionally.
  const relevant = (node: Node) => node instanceof Element &&
    (node.matches(geometrySelector) || !!node.querySelector(geometrySelector));
  const mutation = new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(relevant))) {
      dirty = true;
      schedule();
    }
  });
  const attributes = new MutationObserver(records => {
    if (records.some(record => record.attributeName === "class")) dirty = true;
    schedule();
  });
  mutation.observe(document.body, { subtree: true, childList: true });
  function transition(event: Event) {
    if (event.target instanceof Element && event.target.matches(geometrySelector)) schedule();
  }
  const events = ["transitionrun", "transitionstart", "transitionend", "transitioncancel"];
  for (const event of events) document.addEventListener(event, transition, true);
  win.addEventListener("resize", schedule);
  update();
  return () => {
    disposed = true;
    win.cancelAnimationFrame(frame);
    resize.disconnect();
    mutation.disconnect();
    attributes.disconnect();
    for (const event of events) document.removeEventListener(event, transition, true);
    win.removeEventListener("resize", schedule);
    if (owners.get(root) === owner) {
      attachedSlot?.removeAttribute("data-bookmark-rail-owner");
      owners.delete(root);
      root.removeAttribute("data-bookmark-rail-attached");
    }
  };
}

export function useBookmarkRailGeometry() {
  useLayoutEffect(() => installBookmarkRailGeometry(document), []);
}
