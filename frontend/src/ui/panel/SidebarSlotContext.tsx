import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { BookmarkKind } from "./Bookmark";
import { closeOverlappingBookmark } from "./bookmarkTransition";
import {
  SidebarHostContext,
  type SidebarHostContextValue,
  type SidebarHostSlots,
  type SidebarPanelCallbacks,
} from "./sidebarSlot";

export function SidebarHostProvider({ children }: { children: ReactNode }) {
  const [slots, setSlots] = useState<SidebarHostSlots | null>(null);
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

  const mountSlots = useCallback((next: SidebarHostSlots | null) => {
    setSlots((previous) => {
      if (previous?.headerEl === next?.headerEl && previous?.bodyEl === next?.bodyEl) {
        return previous;
      }
      if (!next && closingRef.current) {
        const pending = closingRef.current;
        closingRef.current = null;
        setClosingKind(null);
        invokeClosed(pending);
      }
      return next;
    });
  }, [invokeClosed]);

  const finishClose = useCallback(() => {
    const closing = closingRef.current;
    if (!closing) return;
    closingRef.current = null;
    setClosingKind(null);
    invokeClosed(closing);
  }, [invokeClosed]);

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
      if (reduced) {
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
      slots,
      activeKind,
      closingKind,
      mountSlots,
      setPanelState,
      finishClose,
    }),
    [slots, activeKind, closingKind, mountSlots, setPanelState, finishClose],
  );

  return (
    <SidebarHostContext.Provider value={value}>
      {children}
    </SidebarHostContext.Provider>
  );
}
