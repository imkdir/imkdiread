import { useLayoutEffect, useRef, type RefObject } from "react";

const interactive = "button, input, textarea, select, a, label, [contenteditable]:not([contenteditable=false]), [role=button], [role=slider], [role=menuitem], [data-pane-no-drag]";
const velocityWindow = 100;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

type PositionSample = { x: number; time: number };
type SettleMotion = { animation: Animation; delta: number; duration: number; slope: number };

function recordPosition(samples: PositionSample[], x: number, time: number) {
  samples.push({ x, time });
  while (samples.length > 1 && samples[0].time < time - velocityWindow) samples.shift();
}

function releaseVelocity(samples: PositionSample[], time: number) {
  const last = samples[samples.length - 1];
  const first = samples[0];
  const elapsed = last.time - first.time;
  if (elapsed < 1) return 0;
  // A stationary hold must not inherit an earlier flick.
  const freshness = 1 - clamp((time - last.time - 25) / 90, 0, 1);
  const recent = samples[samples.length - 2];
  const average = (last.x - first.x) / elapsed;
  const recentElapsed = last.time - recent.time;
  const instantaneous = recentElapsed >= 4 ? (last.x - recent.x) / recentElapsed : average;
  return (average * 0.35 + instantaneous * 0.65) * freshness;
}

function settleTiming(delta: number, velocity: number) {
  const distance = Math.abs(delta);
  // Keep the animation monotone: momentum away from the slot cannot send a
  // pane outside the split. Distance is in px, velocity is in px/ms.
  const toward = Math.max(0, -Math.sign(delta) * velocity);
  const restDuration = clamp(100 + 10 * Math.sqrt(distance), 110, 360);
  const duration = clamp(restDuration / (1 + toward * restDuration / (2 * distance)), 75, 360);
  const slope = clamp(toward * duration / distance, 0, 3);
  // With linear Bezier time, y1 = slope/3 sets the initial derivative;
  // y2 = 1 makes the arrival velocity zero without overshooting.
  return { duration, slope, easing: `cubic-bezier(${1 / 3},${slope / 3},${2 / 3},1)` };
}

export type PaneDetach = {
  admit: (panel: HTMLElement) => boolean;
  begin?: (panel: HTMLElement) => boolean;
  cancel?: (panel: HTMLElement) => void;
  drop: (x: number, y: number, panel: HTMLElement) => boolean;
};
type PanelDrag = { pointer: number; node: HTMLElement; x: number; y: number; active: boolean };

type PaneDrag = {
  pointer: number;
  node: HTMLElement;
  sibling: HTMLElement;
  startX: number;
  startLeft: number;
  width: number;
  lastX: number;
  samples: PositionSample[];
  originalReversed: boolean;
  active: boolean;
};

/** Reorder the physical two-pane split, never the mounted feature tree. */
function installPaneReorder(root: HTMLElement, storageKey: string, companion: string, primary: string, initialReversed: boolean, enabled: boolean, detach: RefObject<PaneDetach | undefined>, detachEnabled: boolean) {
  const slots = () => Array.from(root.querySelectorAll<HTMLElement>(":scope > [data-pane-id]:not(.plato-pane-slot--detached)"));
  let reversed = initialReversed;
  try {
    const order: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Array.isArray(order) && order.length === 2) {
      if (order[0] === primary && order[1] === companion) reversed = true;
      if (order[0] === companion && order[1] === primary) reversed = false;
    }
  } catch { /* Storage is optional. */ }
  function setOrder(value: boolean) {
    reversed = value;
    root.dataset.paneOrder = value ? "reversed" : "normal";
  }
  setOrder(reversed);
  if (!enabled && !detachEnabled) return () => { delete root.dataset.paneOrder; };
  const interactionRoot = detachEnabled ? root.parentElement ?? root : root;
  let panelDrag: PanelDrag | undefined;
  let drag: PaneDrag | undefined;
  const animations = new Map<HTMLElement, SettleMotion>();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const left = (node: HTMLElement) => node.getBoundingClientRect().left;
  // Relative left changes only presentation; unlike transform, it does not
  // turn fixed-position bookmark descendants into pane-local overlays.
  const layoutLeft = (node: HTMLElement) => left(node) - (parseFloat(getComputedStyle(node).left) || 0);
  function stopAnimation(node: HTMLElement) {
    animations.get(node)?.animation.cancel();
    animations.delete(node);
  }
  function animationVelocity(node: HTMLElement) {
    const motion = animations.get(node);
    const time = motion?.animation.currentTime;
    if (!motion || typeof time !== "number") return 0;
    const t = clamp(time / motion.duration, 0, 1);
    // Derivative of the same cubic used by WAAPI, in px/ms.
    const y1 = motion.slope / 3;
    const derivative = 3 * (1 - t) * ((1 - t) * y1 + 2 * t * (1 - y1));
    return -motion.delta * derivative / motion.duration;
  }
  function settle(node: HTMLElement, from: number, velocity = 0) {
    stopAnimation(node);
    node.style.removeProperty("left");
    const delta = from - left(node);
    if (reduceMotion.matches || Math.abs(delta) < 0.5) return;
    const { duration, slope, easing } = settleTiming(delta, velocity);
    const animation = node.animate([{ left: `${delta}px` }, { left: "0px" }], { duration, easing });
    animations.set(node, { animation, delta, duration, slope });
    animation.onfinish = () => { if (animations.get(node)?.animation === animation) animations.delete(node); };
  }
  function persist() {
    try { localStorage.setItem(storageKey, JSON.stringify(reversed ? [primary, companion] : [companion, primary])); }
    catch { /* Current layout remains usable without storage. */ }
  }
  function finish(commit: boolean, animate = true, time = performance.now()) {
    const current = drag;
    if (!current) return;
    drag = undefined;
    if (current.active) {
      const nodeLeft = left(current.node);
      if (commit) {
        persist();
        // The sibling is already traveling toward the committed order. Do
        // not restart that animation simply because the pointer was released.
        if (animate) settle(current.node, nodeLeft, releaseVelocity(current.samples, time));
        else current.node.style.removeProperty("left");
      } else {
        const siblingLeft = left(current.sibling);
        const siblingVelocity = animationVelocity(current.sibling);
        stopAnimation(current.sibling);
        setOrder(current.originalReversed);
        if (animate) {
          settle(current.node, nodeLeft);
          settle(current.sibling, siblingLeft, siblingVelocity);
        } else current.node.style.removeProperty("left");
      }
      delete current.node.dataset.paneDragging;
      delete root.dataset.paneDragging;
      if (root.hasPointerCapture(current.pointer)) root.releasePointerCapture(current.pointer);
    }
  }
  function finishPanel(event?: PointerEvent, commit = false) {
    const current = panelDrag;
    if (!current) return;
    panelDrag = undefined;
    const { node, pointer, active } = current;
    const dx = event ? event.clientX - current.x : 0, dy = event ? event.clientY - current.y : 0;
    if (active && commit && event) node.style.translate = `${dx}px ${dy}px`;
    const accepted = active && commit && event && detach.current?.drop(event.clientX, event.clientY, node);
    if (active && !reduceMotion.matches && node.isConnected) {
      const from = node.style.translate || `${dx}px ${dy}px`;
      if (!accepted) node.animate([{ translate: from }, { translate: "0px 0px" }], { duration: 200, easing: "ease-out" });
    }
    // Accepted drops transfer presentation ownership synchronously; never
    // fade or slide the source surface away as a dismissed panel.
    node.style.removeProperty("translate");
    delete node.dataset.paneDragging;
    if (active && !accepted) detach.current?.cancel?.(node);
    if (interactionRoot.hasPointerCapture(pointer)) interactionRoot.releasePointerCapture(pointer);
  }
  function pointerDown(event: PointerEvent) {
    if (drag || panelDrag || event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
    const header = event.target.closest("[data-pane-drag-header]");
    if (!header || event.target.closest(interactive)) return;
    const panel = header.closest<HTMLElement>(".plato-slide-panel__content");
    if (panel) {
      if (detach.current?.admit(panel)) {
        panelDrag = { pointer: event.pointerId, node: panel, x: event.clientX, y: event.clientY, active: false };
        // Prevent native image drag/selection before the shared threshold.
        event.preventDefault();
      }
      return;
    }
    if (!enabled || header.closest(".plato-slide-panel")) return;
    const node = header.closest<HTMLElement>("[data-pane-id]");
    const visible = slots();
    if (!node || node.parentElement !== root || visible.length !== 2 || !visible.includes(node)) return;
    const sibling = visible.find(candidate => candidate !== node)!;
    const startLeft = left(node);
    drag = { pointer: event.pointerId, node, sibling, startX: event.clientX, startLeft,
      width: node.getBoundingClientRect().width, lastX: event.clientX, samples: [{ x: startLeft, time: event.timeStamp }], originalReversed: reversed, active: false };
    event.preventDefault();
  }
  function pointerMove(event: PointerEvent) {
    if (panelDrag?.pointer === event.pointerId) {
      const current = panelDrag;
      const dx = event.clientX - current.x, dy = event.clientY - current.y;
      if (!current.active) {
        if (Math.hypot(dx, dy) < 5) return;
        if (!detach.current?.admit(current.node)) { finishPanel(); return; }
        if (detach.current?.begin && !detach.current.begin(current.node)) { finishPanel(); return; }
        current.active = true;
        interactionRoot.setPointerCapture(current.pointer);
        current.node.dataset.paneDragging = "true";
        window.getSelection()?.removeAllRanges();
      }
      event.preventDefault();
      current.node.style.translate = `${dx}px ${dy}px`;
      return;
    }
    const current = drag;
    if (!current || current.pointer !== event.pointerId) return;
    const dx = event.clientX - current.startX;
    if (!current.active) {
      if (Math.abs(dx) < 5) return;
      current.active = true;
      const from = left(current.node);
      // Re-grabbing a settling pane starts at its current visual position,
      // not the position it occupied on pointerdown.
      current.startLeft = from;
      current.samples[0].x = from;
      stopAnimation(current.node);
      current.node.style.left = `${from - layoutLeft(current.node)}px`;
      root.setPointerCapture(current.pointer);
      current.node.dataset.paneDragging = "true";
      root.dataset.paneDragging = "true";
    }
    event.preventDefault();
    const bounds = root.getBoundingClientRect();
    const desired = Math.max(bounds.left, Math.min(bounds.right - current.width, current.startLeft + dx));
    const siblingStart = layoutLeft(current.sibling);
    const nodeStart = layoutLeft(current.node);
    const movingRight = event.clientX > current.lastX;
    const movingLeft = event.clientX < current.lastX;
    current.lastX = event.clientX;
    // Cross exactly half of the dragged pane's own width into the other pane.
    const crosses = nodeStart < siblingStart
      ? movingRight && desired + current.width / 2 >= siblingStart
      : movingLeft && desired + current.width / 2 <= siblingStart + current.sibling.getBoundingClientRect().width;
    if (crosses) {
      const siblingFrom = left(current.sibling);
      const siblingVelocity = animationVelocity(current.sibling);
      stopAnimation(current.sibling);
      setOrder(!reversed);
      settle(current.sibling, siblingFrom, siblingVelocity);
    }
    current.node.style.left = `${desired - layoutLeft(current.node)}px`;
    recordPosition(current.samples, desired, event.timeStamp);
  }
  const pointerUp = (event: PointerEvent) => { if (panelDrag?.pointer === event.pointerId) finishPanel(event, true); if (drag?.pointer === event.pointerId) finish(true, true, event.timeStamp); };
  const pointerCancel = (event: PointerEvent) => { if (panelDrag?.pointer === event.pointerId) finishPanel(); if (drag?.pointer === event.pointerId) finish(false); };
  const cancel = () => {
    finishPanel();
    finish(false, false);
    for (const node of animations.keys()) stopAnimation(node);
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && panelDrag) { event.preventDefault(); event.stopImmediatePropagation(); finishPanel(); return; }
    if (event.key === "Escape" && drag) { event.preventDefault(); event.stopImmediatePropagation(); finish(false); }
  };
  interactionRoot.addEventListener("pointerdown", pointerDown);
  interactionRoot.addEventListener("lostpointercapture", pointerCancel);
  window.addEventListener("pointermove", pointerMove, { passive: false });
  window.addEventListener("pointerup", pointerUp);
  window.addEventListener("pointercancel", pointerCancel);
  window.addEventListener("blur", cancel);
  window.addEventListener("resize", cancel);
  window.addEventListener("keydown", escape, true);
  return () => {
    cancel();
    interactionRoot.removeEventListener("pointerdown", pointerDown);
    interactionRoot.removeEventListener("lostpointercapture", pointerCancel);
    window.removeEventListener("pointermove", pointerMove);
    window.removeEventListener("pointerup", pointerUp);
    window.removeEventListener("pointercancel", pointerCancel);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("resize", cancel);
    window.removeEventListener("keydown", escape, true);
    delete root.dataset.paneOrder;
  };
}

export function usePaneReorder(probeRef: RefObject<HTMLSpanElement | null>, storageKey: string, companion: string, primary: string, initialReversed: boolean, enabled: boolean, detach?: PaneDetach) {
  const detachEnabled = detach !== undefined;
  const detachRef = useRef(detach);
  useLayoutEffect(() => { detachRef.current = detach; }, [detach]);
  useLayoutEffect(() => {
    const root = probeRef.current?.parentElement;
    if (!root) return;
    return installPaneReorder(root, storageKey, companion, primary, initialReversed, enabled, detachRef, detachEnabled);
  }, [probeRef, storageKey, companion, primary, initialReversed, enabled, detachEnabled]);
}
