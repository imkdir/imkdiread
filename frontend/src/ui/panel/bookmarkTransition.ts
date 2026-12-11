import { panelMotionDuration } from "./panelMotionDuration";

export interface PanelHandoffController {
  has: (id: string) => boolean;
  begin: (id: string, target: HTMLElement) => (() => void) | void;
  cancelForBookmark: (bookmark: HTMLElement) => void;
}

let handoffController: PanelHandoffController | undefined;

export function registerPanelHandoff(controller: PanelHandoffController) {
  handoffController = controller;
}

export function hasRegisteredPanelHandoff(id: string): boolean {
  return handoffController?.has(id) ?? false;
}

export function beginRegisteredPanelHandoff(id: string, target: HTMLElement) {
  return handoffController?.begin(id, target);
}

type ActiveBookmark = { close: () => void; node: HTMLElement; overlapping: boolean };
let activeBookmark: ActiveBookmark | undefined;
let recentlyClosed: (ActiveBookmark & { width: number }) | undefined;
const widthAnimations = new WeakMap<HTMLElement, Animation>();
const switchOwners = new WeakMap<HTMLElement, symbol>();
const activePanelListeners = new Set<() => void>();

function notifyActiveBookmarkPanel() {
  for (const listener of [...activePanelListeners]) {
    listener();
  }
}

export function getActiveBookmarkPanel(options?: { overlappingOnly?: boolean }): HTMLElement | undefined {
  if (options?.overlappingOnly && activeBookmark?.overlapping === false) return undefined;
  return activeBookmark?.node.isConnected ? activeBookmark.node : undefined;
}

export function subscribeActiveBookmarkPanel(listener: () => void): () => void {
  activePanelListeners.add(listener);
  return () => {
    activePanelListeners.delete(listener);
  };
}

function cancelBookmarkWidthAnimation(node: HTMLElement) {
  const animation = widthAnimations.get(node);
  widthAnimations.delete(node);
  delete node.dataset.bookmarkWidthFlight;
  delete node.dataset.bookmarkTargetWidth;
  animation?.cancel();
}

/** The actual shared width flight, not an independently estimated duration. */
export function bookmarkWidthAnimation(node: HTMLElement): Animation | undefined {
  return widthAnimations.get(node);
}

/** Release a live panel into another presentation owner, without retaining a
 * closing frame for the next bookmark switch. The drag owns its surface. */
export function releaseBookmarkForTransfer(node: HTMLElement) {
  if (activeBookmark?.node !== node) return;
  activeBookmark = undefined;
  recentlyClosed = undefined;
  cancelBookmarkWidthAnimation(node);
  switchOwners.delete(node);
  delete node.dataset.bookmarkSwitch;
  notifyActiveBookmarkPanel();
}

export function closeActiveBookmark() {
  activeBookmark?.close();
}

export function closeOverlappingBookmark() {
  if (activeBookmark && activeBookmark.overlapping !== false) {
    activeBookmark.close();
  }
}

export function hasOverlappingBookmark(): boolean {
  return Boolean(activeBookmark?.overlapping && activeBookmark.node.isConnected);
}

// The individual panes retain their state and refs. Switching hands off the
// same right-anchored frame rather than running two competing slide transitions.
export function openBookmark(close: () => void, node: HTMLElement, options?: { overlapping?: boolean }) {
  handoffController?.cancelForBookmark(node);
  const overlapping = options?.overlapping ?? true;
  const retained = recentlyClosed;
  const previous = activeBookmark ?? retained;
  const current = { close, node, overlapping };
  activeBookmark = current;
  recentlyClosed = undefined;
  if (previous && previous.node !== node && previous.node.isConnected) {
    if (!overlapping || !previous.overlapping) {
      cancelBookmarkWidthAnimation(previous.node);
      cancelBookmarkWidthAnimation(node);
      switchOwners.delete(node);
      delete node.dataset.bookmarkSwitch;
      previous.close();
    } else {
      const from = retained && previous === retained ? retained.width : previous.node.getBoundingClientRect().width;
      cancelBookmarkWidthAnimation(previous.node);
      cancelBookmarkWidthAnimation(node);
      const owner = Symbol();
      switchOwners.set(previous.node, owner);
      switchOwners.set(node, owner);
      previous.node.dataset.bookmarkSwitch = "outgoing";
      node.dataset.bookmarkSwitch = "incoming";
      const to = node.offsetWidth;
      previous.close();
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (node.dataset.workHandoff !== "incoming" && !reduced && from > 0 && to > 0 && Math.abs(from - to) > 1 && typeof node.animate === "function") {
        node.dataset.bookmarkWidthFlight = "true";
        node.dataset.bookmarkTargetWidth = String(to);
        const animation = node.animate([{ width: `${from}px` }, { width: "var(--panel-layout-width)" }], {
          duration: panelMotionDuration(getComputedStyle(node), "--panel-slide-duration", 320),
          easing: "cubic-bezier(.22,1,.36,1)",
        });
        widthAnimations.set(node, animation);
        const retire = () => {
          if (widthAnimations.get(node) !== animation) return;
          widthAnimations.delete(node);
          delete node.dataset.bookmarkWidthFlight;
          delete node.dataset.bookmarkTargetWidth;
        };
        animation.onfinish = retire;
        animation.oncancel = retire;
      }
      // Keep slide transitions suppressed through the React commit that
      // closes the outgoing bookmark. Handles are not hidden with their tracks.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (switchOwners.get(node) === owner) {
          switchOwners.delete(node);
          if (node.dataset.bookmarkSwitch === "incoming") delete node.dataset.bookmarkSwitch;
        }
        if (switchOwners.get(previous.node) === owner) {
          switchOwners.delete(previous.node);
          // The handoff can hide the old track temporarily. If its owner keeps
          // the panel open, React's open state must win once the handoff ends.
          if (previous.node.dataset.bookmarkSwitch === "outgoing") delete previous.node.dataset.bookmarkSwitch;
        }
      }));
    }
  } else {
    switchOwners.delete(node);
    delete node.dataset.bookmarkSwitch;
  }
  notifyActiveBookmarkPanel();
  return () => {
    if (activeBookmark === current) {
      activeBookmark = undefined;
      const retained = { ...current, width: node.getBoundingClientRect().width };
      cancelBookmarkWidthAnimation(node);
      recentlyClosed = node.dataset.panelTransfer ? undefined : retained;
      queueMicrotask(() => {
        if (recentlyClosed === retained) recentlyClosed = undefined;
        if (!activeBookmark) notifyActiveBookmarkPanel();
      });
    }
  };
}
