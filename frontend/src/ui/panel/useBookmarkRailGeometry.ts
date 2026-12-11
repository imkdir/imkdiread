import { useLayoutEffect } from "react";

const hostSelector = ".plato-slide-panel, .plato-slide-anchor";
const floatingContactSelector = '.plato-slide-panel:not(.is-closed, .plato-slide-panel--content-height, .plato-work-handoff-snapshot, [data-bookmark-switch="outgoing"], [data-work-handoff="incoming"], [data-work-handoff="outgoing"], [data-panel-transfer])';
const surfaceSelector = ".plato-pane-shell--material, .conv-surface, .plato-panel-surface";
const dockedGeometrySelector = `.plato-pane-split, .plato-pane-slot, ${surfaceSelector}`;
const geometrySelector = `${hostSelector}, ${dockedGeometrySelector}`;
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

/** Floating full-height panels share the fixed rail by construction. Publish
 * their destination contact from the committed hosts, rather than depending on
 * ancestor :has() invalidation of an inherited custom property (notably on
 * mobile WebKit). Only docked contact needs geometry measurement. */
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
  let docked: { slot: HTMLElement; surface: HTMLElement | undefined }[] = [];
  let observed = new Set<HTMLElement>();
  let attached = false;
  let attachedSlot: HTMLElement | undefined;
  // Establish a detached initial value even when replacing another layout.
  root.removeAttribute("data-bookmark-docked-contact");

  function publishFloatingContact() {
    if (disposed || owners.get(root) !== owner) return;
    // Structural changes may precede the next geometry frame. Read only the
    // small rail inventory in that case, not the PDF or conversation surface.
    const candidates = dirty ? document.querySelectorAll<HTMLElement>(floatingContactSelector) : hosts;
    const contact = Array.from(candidates).some(host => host.isConnected &&
      host.matches(floatingContactSelector) && Boolean(host.querySelector(":scope > .plato-bookmark")));
    root.toggleAttribute("data-bookmark-floating-contact", contact);
  }

  function schedule() {
    if (!disposed && !frame) frame = win.requestAnimationFrame(update);
  }
  const resize = new ResizeObserver(schedule);
  function refresh() {
    dirty = false;
    hosts = Array.from(document.querySelectorAll<HTMLElement>(hostSelector)).filter(host =>
      !host.classList.contains("plato-work-handoff-snapshot") && !!host.querySelector(":scope > .plato-bookmark"));
    split = document.querySelector<HTMLElement>(".reader-layout .plato-pane-split");
    const next = new Set<HTMLElement>();
    docked = [];
    if (split) {
      for (const host of hosts) next.add(host);
      next.add(split);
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
    // Observe floating hosts on Home too, even when there is no docked split.
    // Handoffs and transfers can change contact without changing open state.
    attributes.disconnect();
    if (split) attributes.observe(root, { attributes: true, attributeFilter: ["style"] });
    for (const node of next) if (!node.matches(hostSelector)) attributes.observe(node, { attributes: true,
      attributeFilter: ["class", "style", "data-pane-order", "data-pane-dragging"] });
    for (const host of hosts) attributes.observe(host, { attributes: true,
      attributeFilter: ["class", "data-bookmark-switch", "data-work-handoff", "data-panel-transfer", ...(split ? ["style"] : [])] });
    publishFloatingContact();
  }
  function update() {
    frame = 0;
    if (disposed || owners.get(root) !== owner) return;
    if (dirty) refresh();
    // Search is a stable viewport-fixed host on both Home and Reader.
    // Its right edge is independent of bookmark overlap/spacing animation.
    const reference = hosts.find(host => host.classList.contains("plato-slide-panel--search")) ?? hosts[0];
    const rail = split ? reference?.getBoundingClientRect() : undefined;
    let contact = false;
    let inFlight = false;
    let contactSlot: HTMLElement | undefined;
    if (rail && rail.height > 0) {
      if (split) {
        const slots = docked.filter(({ slot }) => !slot.classList.contains("plato-pane-slot--detached"));
        // Pane contact is independent of the number of docked panes and
        // the Reader's page layout. A sole pane can own the rail just as
        // either pane of a split can, provided its surface actually arrives.
        // A drag or settle elsewhere does not revoke another pane's contact.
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
    if (contactSlot !== attachedSlot) {
      attachedSlot?.removeAttribute("data-bookmark-rail-owner");
      attachedSlot = contactSlot;
      attachedSlot?.setAttribute("data-bookmark-rail-owner", "");
    }
    if (contact !== attached) {
      attached = contact;
      root.toggleAttribute("data-bookmark-docked-contact", attached);
    }
    if (inFlight) schedule();
  }
  // Watch structural geometry only; edits and streaming text inside a pane
  // must not cause a full document rescan. Portals are included intentionally.
  const relevant = (node: Node, target: Node) => {
    if (!(node instanceof Element)) return false;
    if (node.matches(".plato-bookmark") && target instanceof Element && target.matches(hostSelector)) return true;
    // Home has no docked geometry: only a new split or rail host can
    // establish it. Gallery tile churn cannot trigger document discovery.
    const selector = split && target instanceof Element && split.contains(target)
      ? geometrySelector : `${hostSelector}, .plato-pane-split`;
    return node.matches(selector) || !!node.querySelector(selector);
  };
  const mutation = new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node => relevant(node, record.target)))) {
      dirty = true;
      publishFloatingContact();
      schedule();
    }
  });
  const attributes = new MutationObserver(records => {
    if (records.some(record => record.attributeName === "class" && record.target instanceof Element && !record.target.matches(hostSelector))) dirty = true;
    // Mutation observers see the entire committed selection (including an
    // outgoing/incoming switch), before the next paint. Do not detach the
    // rail between two full-height panels or wait for their slide to finish.
    if (records.some(record => record.target instanceof Element && record.target.matches(hostSelector))) publishFloatingContact();
    if (split || dirty) schedule();
  });
  mutation.observe(document.body, { subtree: true, childList: true });
  function transition(event: Event) {
    if (split && event.target instanceof Element && split.contains(event.target) &&
        event.target.matches(dockedGeometrySelector) && !event.target.closest(".plato-slide-panel")) schedule();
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
      root.removeAttribute("data-bookmark-docked-contact");
      root.removeAttribute("data-bookmark-floating-contact");
    }
  };
}

export function useBookmarkRailGeometry() {
  useLayoutEffect(() => installBookmarkRailGeometry(document), []);
}
