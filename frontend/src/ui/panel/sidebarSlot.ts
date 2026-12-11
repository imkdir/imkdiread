import { createContext, useContext } from "react";
import type { BookmarkKind } from "./Bookmark";

export const READER_SIDEBAR_HEADER_HEIGHT = 40;

export interface SidebarHostSlots {
  headerEl: HTMLElement;
  bodyEl: HTMLElement;
}

export interface SidebarHeaderSlot {
  target: HTMLElement;
  kind: BookmarkKind;
  state: "open" | "closing" | "closed";
}

export interface SidebarPanelCallbacks {
  restorePrevious?: boolean;
  onClose?: () => void;
  onClosed?: () => void;
}

export interface SidebarHostContextValue {
  /** Stable portal targets; null only when this reader uses floating panels. */
  portalTargets: SidebarHostSlots | null;
  activeKind: BookmarkKind | null;
  closingKind: BookmarkKind | null;
  mountSlots: (slots: SidebarHostSlots) => () => void;
  setRendererFallback: (fallback: boolean) => void;
  setPanelState: (kind: BookmarkKind, open: boolean, callbacks?: SidebarPanelCallbacks) => void;
  finishClose: () => void;
}

export const SidebarHostContext = createContext<SidebarHostContextValue | null>(null);

export const SidebarHeaderSlotContext = createContext<SidebarHeaderSlot | null>(null);

export function useSidebarHost() {
  return useContext(SidebarHostContext);
}

export function useSidebarHeaderSlot() {
  return useContext(SidebarHeaderSlotContext);
}
