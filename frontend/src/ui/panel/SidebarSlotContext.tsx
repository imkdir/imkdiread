import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { BookmarkKind } from "./Bookmark";
import { closeOverlappingBookmark } from "./bookmarkTransition";
import {
  SidebarHostContext,
  type SidebarHostContextValue,
  type SidebarHostSlots,
  type SidebarPanelCallbacks,
} from "./sidebarSlot";

import "./ReaderSidebar.css";

export function SidebarHostProvider({ children, enabled, routeKey }: { children: ReactNode; enabled: boolean; routeKey: string }) {
  // The reader owns these targets, not the PDF renderer. Moving them between
  // the loading chrome and the real chrome does not remount a portal subtree.
  const [targets] = useState<SidebarHostSlots>(() => {
    const headerEl = document.createElement("div");
    const bodyEl = document.createElement("div");
    headerEl.className = bodyEl.className = "plato-sidebar-portal-target";
    return { headerEl, bodyEl };
  });
  const mountedOwner = useRef<symbol | null>(null);
  const [fallbackRoute, setFallbackRoute] = useState<string | null>(null);
  const setRendererFallback = useCallback((fallback: boolean) => {
    setFallbackRoute(current => fallback ? routeKey : current === routeKey ? null : current);
  }, [routeKey]);
  const portalTargets = enabled && fallbackRoute !== routeKey ? targets : null;
  const [activeKind, setActiveKind] = useState<BookmarkKind | null>(null);
  const [closingKind, setClosingKind] = useState<BookmarkKind | null>(null);
  const onCloseMap = useRef(new Map<BookmarkKind, (() => void) | undefined>());
  const onClosedMap = useRef(new Map<BookmarkKind, (() => void) | undefined>());
  const activeRef = useRef<BookmarkKind | null>(null);
  const closingRef = useRef<BookmarkKind | null>(null);
  const suspendedRef = useRef<BookmarkKind | null>(null);

  const invokeClosed = useCallback((kind: BookmarkKind | null | undefined) => {
    if (!kind) return;
    onClosedMap.current.get(kind)?.();
  }, []);

  const finishClose = useCallback(() => {
    const closing = closingRef.current;
    if (!closing) return;
    closingRef.current = null;
    setClosingKind(null);
    invokeClosed(closing);
  }, [invokeClosed]);

  const mountSlots = useCallback((next: SidebarHostSlots) => {
    const owner = Symbol();
    mountedOwner.current = owner;
    next.headerEl.appendChild(targets.headerEl);
    next.bodyEl.appendChild(targets.bodyEl);
    // Dismiss floating overlays on native capture, regardless of which
    // renderer is displaying these shared feature panels.
    const dismissOverlay = (event: MouseEvent) => {
      const target = event.target;
      if (event.defaultPrevented || !(target instanceof Element) ||
          target.closest(".plato-slide-panel, .plato-bookmark, dialog, [role=dialog]")) return;
      closeOverlappingBookmark();
    };
    next.headerEl.addEventListener("click", dismissOverlay, true);
    next.bodyEl.addEventListener("click", dismissOverlay, true);
    return () => {
      next.headerEl.removeEventListener("click", dismissOverlay, true);
      next.bodyEl.removeEventListener("click", dismissOverlay, true);
      // A retired renderer must not remove a newer chrome's targets.
      if (mountedOwner.current !== owner) return;
      mountedOwner.current = null;
      targets.headerEl.remove();
      targets.bodyEl.remove();
      finishClose();
    };
  }, [targets, finishClose]);

  const setPanelState = useCallback(
    (kind: BookmarkKind, open: boolean, callbacks?: SidebarPanelCallbacks) => {
      if (callbacks) {
        onCloseMap.current.set(kind, callbacks.onClose);
        onClosedMap.current.set(kind, callbacks.onClosed);
      }
      const currentActive = activeRef.current;
      const currentClosing = closingRef.current;

      if (open) {
        if (currentClosing && currentClosing !== kind) {
          closingRef.current = null;
          setClosingKind(null);
          invokeClosed(currentClosing);
        } else if (currentClosing === kind) {
          closingRef.current = null;
          setClosingKind(null);
        }
        if (currentActive === kind) return;
        if (callbacks?.restorePrevious) {
          suspendedRef.current = currentActive;
        } else {
          const suspended = suspendedRef.current;
          suspendedRef.current = null;
          if (suspended && suspended !== kind) {
            onCloseMap.current.get(suspended)?.();
            invokeClosed(suspended);
          }
          if (currentActive) {
            onCloseMap.current.get(currentActive)?.();
            invokeClosed(currentActive);
          }
        }
        closeOverlappingBookmark();
        activeRef.current = kind;
        setActiveKind(kind);
        return;
      }

      if (suspendedRef.current === kind) {
        suspendedRef.current = null;
        invokeClosed(kind);
        return;
      }
      if (currentActive !== kind) return;
      const suspended = suspendedRef.current;
      if (suspended) {
        suspendedRef.current = null;
        activeRef.current = suspended;
        setActiveKind(suspended);
        invokeClosed(kind);
        return;
      }
      activeRef.current = null;
      setActiveKind(null);

      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduced || !mountedOwner.current) {
        if (currentClosing) {
          closingRef.current = null;
          setClosingKind(null);
        }
        invokeClosed(kind);
        return;
      }

      closingRef.current = kind;
      setClosingKind(kind);
    },
    [invokeClosed],
  );

  const value = useMemo<SidebarHostContextValue>(
    () => ({
      portalTargets,
      setRendererFallback,
      activeKind,
      closingKind,
      mountSlots,
      setPanelState,
      finishClose,
    }),
    [portalTargets, setRendererFallback, activeKind, closingKind, mountSlots, setPanelState, finishClose],
  );

  return (
    <SidebarHostContext.Provider value={value}>
      {children}
    </SidebarHostContext.Provider>
  );
}
