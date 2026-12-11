import { beginRegisteredPanelHandoff, hasRegisteredPanelHandoff, openBookmark } from "./bookmarkTransition";
import { useEffect, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { PaneShell } from "../pane";
import { AppIcon, type AppIconName } from "../icon";
import { SidebarHeaderSlotContext, useSidebarHost } from "./sidebarSlot";
import { useContentPanelAnchor } from "./useContentPanelAnchor";
import { usePanelSlideTiming } from "./usePanelSlideTiming";

const bookmarkLabels = {
  menu: "Work Info",
  reader: "Reader",
  "reader-preferences": "Reader preferences",
  conversation: "Conversations",
  quotes: "Quotes",
  "release-notes": "Release Notes",
  search: "Library",
  inbox: "Profile",
  dictionary: "Dictionary",
  "reading-focus": "Reading Guide",
  loupe: "Loupe",
  "palace-calendar": "Calendar",
  "palace-search": "Search Quotes",
  "palace-selection": "Selection",
  "palace-zoom": "Zoom",
} as const;

export type BookmarkKind = keyof typeof bookmarkLabels;
export type PanelSize = "compact" | "standard" | "conversation" | "expanded";
export type SlidePanelMode = "inline" | "open" | "closed";

const bookmarkIcons: Record<BookmarkKind, AppIconName> = {
  menu: "book-open",
  reader: "book-open",
  "reader-preferences": "settings",
  conversation: "conversation",
  quotes: "quotation-back",
  "release-notes": "calendar",
  search: "search",
  inbox: "person",
  dictionary: "dictionary",
  "reading-focus": "focus",
  loupe: "loupe",
  "palace-calendar": "calendar",
  "palace-search": "search",
  "palace-selection": "selection",
  "palace-zoom": "expand",
};

const bookmarkHoverIcons: Partial<Record<AppIconName, AppIconName>> = {
  "book-open": "book-open-hover",
  conversation: "conversation-colored",
  search: "search-colored",
  calendar: "calendar-colored",
  person: "person-colored",
};

const defaultPanelSizes: Record<BookmarkKind, PanelSize> = {
  menu: "compact",
  reader: "expanded",
  "reader-preferences": "standard",
  conversation: "conversation",
  quotes: "standard",
  "release-notes": "standard",
  search: "standard",
  inbox: "standard",
  dictionary: "compact",
  "reading-focus": "compact",
  loupe: "compact",
  "palace-calendar": "compact",
  "palace-search": "standard",
  "palace-selection": "standard",
  "palace-zoom": "standard",
};

export function BookmarkAnchor({
  kind,
  className,
  children,
}: {
  kind: BookmarkKind;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={["plato-slide-anchor", `plato-slide-anchor--${kind}`, className].filter(Boolean).join(" ")}>
      {children}
    </div>
  );
}

export function BookmarkHandle({
  kind,
  label = bookmarkLabels[kind],
  icon = bookmarkIcons[kind],
  isOpen,
  overlapping = true,
  onToggle,
  onClose,
  hasUnread,
  popToken,
  disabled = false,
}: {
  kind: BookmarkKind;
  label?: string;
  icon?: AppIconName;
  isOpen: boolean;
  overlapping?: boolean;
  onToggle: () => void;
  onClose?: () => void;
  hasUnread?: boolean;
  popToken?: number;
  disabled?: boolean;
}) {
  const isGuide = kind === "reading-focus";
  const isToggle = isGuide || kind === "loupe" || kind === "palace-selection";
  const isAction = kind === "palace-zoom";
  const restingIcon = isGuide ? (isOpen ? "reading-guide-on" : "reading-guide-off") : icon;
  const hoverIcon = isGuide ? undefined : bookmarkHoverIcons[icon];
  const iconRef = useRef<HTMLSpanElement>(null);
  const closeRef = useRef(onClose ?? onToggle);

  useLayoutEffect(() => {
    closeRef.current = onClose ?? onToggle;
  }, [onClose, onToggle]);

  useLayoutEffect(() => {
    if (!overlapping) return;
    const panel = iconRef.current?.closest<HTMLElement>(".plato-slide-panel, .plato-slide-anchor");
    if (isOpen && !isToggle && panel) return openBookmark(() => closeRef.current(), panel, { overlapping });
  }, [isOpen, isToggle, overlapping]);

  useEffect(() => {
    const iconEl = iconRef.current;
    if (!popToken || !iconEl) return;
    iconEl.classList.remove("is-popping");
    void iconEl.offsetWidth;
    iconEl.classList.add("is-popping");
  }, [popToken]);

  return (
    <button
      type="button"
      id={`reader-${kind}-bookmark`}
      className={`plato-bookmark plato-bookmark--${kind}`}
      aria-label={hasUnread ? `${label} (unread notifications)` : label}
      title={label}
      aria-expanded={isToggle || isAction ? undefined : isOpen}
      aria-pressed={isToggle ? isOpen : undefined}
      aria-controls={isToggle || isAction || disabled ? undefined : `reader-${kind}-panel`}
      onClick={onToggle}
      disabled={disabled}
    >
      <span className="plato-bookmark__reflection" aria-hidden="true" />
      <span
        ref={iconRef}
        className={hoverIcon ? "plato-bookmark__icon plato-bookmark__icon--has-hover" : "plato-bookmark__icon"}
        onAnimationEnd={(event) => {
          if (event.currentTarget === event.target) {
            event.currentTarget.classList.remove("is-popping");
          }
        }}
      >
        <span className="plato-bookmark__resting-icon"><AppIcon name={restingIcon} size={19} /></span>
        {hoverIcon && <span className="plato-bookmark__hover-icon"><AppIcon name={hoverIcon} size={19} /></span>}
        {hasUnread && <span className="plato-bookmark__unread" aria-hidden="true" />}
      </span>
    </button>
  );
}

export function PanelShell({
  kind,
  size,
  animateWidth = false,
  height = "viewport",
  strip = false,
  sidebarSlot = false,
  hideBookmark = false,
  restorePreviousSidebarPane = false,
  handoffWorkId,
  label = bookmarkLabels[kind],
  icon = bookmarkIcons[kind],
  mode,
  transfer,
  onToggle = () => {},
  onClose,
  onClosed,
  panelRef,
  hasUnread,
  popToken,
  className,
  children,
}: {
  kind: BookmarkKind;
  size?: PanelSize;
  animateWidth?: boolean;
  height?: "viewport" | "content";
  strip?: boolean;
  sidebarSlot?: boolean;
  hideBookmark?: boolean;
  restorePreviousSidebarPane?: boolean;
  handoffWorkId?: string;
  transfer?: "dragging" | "settling";
  label?: string;
  icon?: AppIconName;
  onClose?: () => void;
  onClosed?: () => void;
  panelRef?: Ref<HTMLElement>;
  hasUnread?: boolean;
  popToken?: number;
  className?: string;
  children: ReactNode;
} & ({ mode: "inline"; onToggle?: () => void } | { mode: SlidePanelMode; onToggle: () => void })) {
  const inline = mode === "inline";
  const closed = mode === "closed";
  const resolvedSize = size ?? defaultPanelSizes[kind];
  const sidebarHost = useSidebarHost();
  const sidebarSlots = sidebarHost?.portalTargets ?? null;
  const useSidebar = Boolean(sidebarSlot && !inline && sidebarSlots);
  const slideRef = usePanelSlideTiming<HTMLDivElement>();
  useContentPanelAnchor(slideRef, !useSidebar && !inline && height === "content", !closed);
  const incomingHandoff = !useSidebar && !closed && !inline && handoffWorkId !== undefined && hasRegisteredPanelHandoff(handoffWorkId);
  useLayoutEffect(() => {
    if (incomingHandoff && handoffWorkId && slideRef.current) return beginRegisteredPanelHandoff(handoffWorkId, slideRef.current);
  }, [incomingHandoff, handoffWorkId, slideRef]);

  useLayoutEffect(() => {
    const node = slideRef.current;
    if (!node) return;
    if (useSidebar || inline || !animateWidth || closed) {
      node.removeAttribute("data-animate-width");
      return;
    }
    let outerFrame = 0;
    let innerFrame = 0;
    outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        node.setAttribute("data-animate-width", "true");
      });
    });
    return () => {
      window.cancelAnimationFrame(outerFrame);
      window.cancelAnimationFrame(innerFrame);
    };
  }, [animateWidth, closed, inline, slideRef, useSidebar]);

  const onCloseRef = useRef(onClose ?? onToggle);
  const onClosedRef = useRef(onClosed);
  useLayoutEffect(() => {
    onCloseRef.current = onClose ?? onToggle;
    onClosedRef.current = onClosed;
  });
  useLayoutEffect(() => {
    const node = slideRef.current;
    if (!useSidebar && closed && node?.dataset.bookmarkSwitch === "outgoing") {
      onClosedRef.current?.();
    }
  }, [closed, slideRef, useSidebar]);

  useLayoutEffect(() => {
    const node = slideRef.current;
    if (hideBookmark && !useSidebar && !inline && !closed && node) {
      return openBookmark(() => onCloseRef.current(), node);
    }
  }, [hideBookmark, useSidebar, inline, closed, slideRef]);

  const setSidebarPanelState = sidebarHost?.setPanelState;
  useLayoutEffect(() => {
    if (!useSidebar || !setSidebarPanelState) return;
    setSidebarPanelState(kind, !closed, {
      restorePrevious: restorePreviousSidebarPane,
      onClose: () => onCloseRef.current(),
      onClosed: () => onClosedRef.current?.(),
    });
  }, [useSidebar, setSidebarPanelState, kind, closed, restorePreviousSidebarPane]);

  useLayoutEffect(() => {
    if (!useSidebar || !setSidebarPanelState) return;
    return () => {
      setSidebarPanelState(kind, false);
    };
  }, [useSidebar, setSidebarPanelState, kind]);

  if (useSidebar && sidebarSlots) {
    const panelState: "open" | "closing" | "closed" = !closed && sidebarHost?.activeKind === kind
      ? "open"
      : sidebarHost?.closingKind === kind
        ? "closing"
        : "closed";
    return (
      <>
        {!hideBookmark && <BookmarkAnchor kind={kind}>
          <BookmarkHandle
            kind={kind}
            label={label}
            icon={icon}
            isOpen={panelState === "open"}
            overlapping={false}
            onToggle={!closed && panelState === "closed" ? () => setSidebarPanelState?.(kind, true) : onToggle}
            onClose={onClose}
            hasUnread={hasUnread}
            popToken={popToken}
          />
        </BookmarkAnchor>}
        {createPortal(
          <SidebarHeaderSlotContext.Provider value={{ target: sidebarSlots.headerEl, kind, state: panelState }}>
            <section
              id={`reader-${kind}-panel`}
              ref={panelRef}
              aria-label={label}
              tabIndex={-1}
              className={["plato-sidebar-panel__body", className].filter(Boolean).join(" ")}
              data-sidebar-kind={kind}
              data-sidebar-state={panelState}
              hidden={panelState === "closed"}
              inert={panelState !== "open"}
            >
              {children}
            </section>
          </SidebarHeaderSlotContext.Provider>,
          sidebarSlots.bodyEl,
        )}
      </>
    );
  }

  return (
    <PaneShell
      ref={slideRef}
      layout={inline ? "fill" : "external"}
      data-work-handoff={incomingHandoff ? "incoming" : undefined}
      data-panel-transfer={transfer}
      className={[
        !inline && `plato-slide-panel plato-slide-panel--${kind} plato-slide-panel--size-${resolvedSize}`,
        !inline && height === "content" && "plato-slide-panel--content-height",
        !inline && height === "content" && strip && "plato-slide-panel--strip",
        closed && "is-closed",
        className,
      ].filter(Boolean).join(" ")}
    >
      {!inline && !hideBookmark && (
        <BookmarkHandle
          kind={kind}
          label={label}
          icon={icon}
          isOpen={!closed && !transfer}
          disabled={Boolean(transfer)}
          onToggle={onToggle}
          onClose={onClose}
          hasUnread={hasUnread}
          popToken={popToken}
        />
      )}
      {transfer !== "settling" && <div className="plato-slide-panel__track">
        <section
          id={`reader-${kind}-panel`}
          ref={panelRef}
          aria-label={label}
          tabIndex={-1}
          className="plato-slide-panel__content"
          inert={closed}
          onTransitionEnd={(event) => {
            if (closed && event.target === event.currentTarget &&
                event.propertyName === "opacity") {
              onClosed?.();
            }
          }}
        >
          {children}
        </section>
      </div>}
    </PaneShell>
  );
}

// Compatibility export: existing panel consumers share the same shell.
export { PanelShell as SlidePanel };
