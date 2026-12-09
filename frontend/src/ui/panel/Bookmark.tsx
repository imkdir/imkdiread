import { useEffect, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { PaneShell } from "../pane/PaneShell";
import { AppIcon, type AppIconName } from "../../components/AppIcon";
import { useContentPanelAnchor } from "./useContentPanelAnchor";
import { usePanelSlideTiming } from "./usePanelSlideTiming";
import { beginWorkPanelHandoff, cancelWorkPanelHandoffForBookmark, hasWorkPanelHandoff } from "./workPanelTransition";

const bookmarkLabels = {
  menu: "Work Info",
  reader: "Reader",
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

type ActiveBookmark = { close: () => void; node: HTMLElement };
let activeBookmark: ActiveBookmark | undefined;
let recentlyClosed: (ActiveBookmark & { width: number }) | undefined;
const widthAnimations = new WeakMap<HTMLElement, Animation>();
const switchOwners = new WeakMap<HTMLElement, symbol>();

function cancelBookmarkWidthAnimation(node: HTMLElement) {
  const animation = widthAnimations.get(node);
  widthAnimations.delete(node);
  delete node.dataset.bookmarkWidthFlight;
  animation?.cancel();
}

/** The actual shared width flight, not an independently estimated duration. */
export function bookmarkWidthAnimation(node: HTMLElement): Animation | undefined {
  return widthAnimations.get(node);
}

export function closeActiveBookmark() {
  activeBookmark?.close();
}

// The individual panes retain their state and refs. Switching hands off the
// same right-anchored frame rather than running two competing slide transitions.
function openBookmark(close: () => void, node: HTMLElement) {
  cancelWorkPanelHandoffForBookmark(node);
  const retained = recentlyClosed;
  const previous = activeBookmark ?? retained;
  const current = { close, node };
  activeBookmark = current;
  recentlyClosed = undefined;
  if (previous && previous.node !== node && previous.node.isConnected) {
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
      const animation = node.animate([{ width: `${from}px` }, { width: "var(--panel-layout-width)" }], {
        duration: parseFloat(getComputedStyle(node).getPropertyValue("--panel-slide-duration")) || 320,
        easing: "cubic-bezier(.22,1,.36,1)",
      });
      widthAnimations.set(node, animation);
      const retire = () => {
        if (widthAnimations.get(node) !== animation) return;
        widthAnimations.delete(node);
        delete node.dataset.bookmarkWidthFlight;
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
  } else {
    switchOwners.delete(node);
    delete node.dataset.bookmarkSwitch;
  }
  return () => {
    if (activeBookmark === current) {
      activeBookmark = undefined;
      const retained = { ...current, width: node.getBoundingClientRect().width };
      cancelBookmarkWidthAnimation(node);
      recentlyClosed = retained;
      queueMicrotask(() => { if (recentlyClosed === retained) recentlyClosed = undefined; });
    }
  };
}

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
  onToggle,
  onClose,
  hasUnread,
  popToken,
}: {
  kind: BookmarkKind;
  label?: string;
  icon?: AppIconName;
  isOpen: boolean;
  onToggle: () => void;
  onClose?: () => void;
  hasUnread?: boolean;
  popToken?: number;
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
    const panel = iconRef.current?.closest<HTMLElement>(".plato-slide-panel");
    if (isOpen && !isToggle && panel) return openBookmark(() => closeRef.current(), panel);
  }, [isOpen, isToggle]);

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
      aria-controls={isToggle || isAction ? undefined : `reader-${kind}-panel`}
      onClick={onToggle}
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
  handoffWorkId,
  label = bookmarkLabels[kind],
  icon = bookmarkIcons[kind],
  mode,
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
  handoffWorkId?: string;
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
  const slideRef = usePanelSlideTiming<HTMLDivElement>();
  useContentPanelAnchor(slideRef, !inline && height === "content", !closed);
  const incomingHandoff = !closed && !inline && handoffWorkId !== undefined && hasWorkPanelHandoff(handoffWorkId);
  useLayoutEffect(() => {
    if (incomingHandoff && handoffWorkId && slideRef.current) return beginWorkPanelHandoff(handoffWorkId, slideRef.current);
  }, [incomingHandoff, handoffWorkId, slideRef]);

  useLayoutEffect(() => {
    const node = slideRef.current;
    if (!node) return;
    if (inline || !animateWidth || closed) {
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
  }, [animateWidth, closed, inline, slideRef]);

  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  useLayoutEffect(() => {
    const node = slideRef.current;
    if (closed && node?.dataset.bookmarkSwitch === "outgoing") {
      onClosedRef.current?.();
    }
  }, [closed, slideRef]);

  return (
    <PaneShell
      ref={slideRef}
      layout={inline ? "fill" : "external"}
      data-work-handoff={incomingHandoff ? "incoming" : undefined}
      className={[
        !inline && `plato-slide-panel plato-slide-panel--${kind} plato-slide-panel--size-${resolvedSize}`,
        !inline && height === "content" && "plato-slide-panel--content-height",
        !inline && height === "content" && strip && "plato-slide-panel--strip",
        closed && "is-closed",
        className,
      ].filter(Boolean).join(" ")}
    >
      {!inline && (
        <BookmarkHandle
          kind={kind}
          label={label}
          icon={icon}
          isOpen={!closed}
          onToggle={onToggle}
          onClose={onClose}
          hasUnread={hasUnread}
          popToken={popToken}
        />
      )}
      <div className="plato-slide-panel__track">
        <section
          id={`reader-${kind}-panel`}
          ref={panelRef}
          aria-label={label}
          tabIndex={-1}
          className="plato-slide-panel__content"
          inert={closed}
          onTransitionEnd={(event) => {
            if (closed && event.target === event.currentTarget &&
                (event.propertyName === "left" || event.propertyName === "transform")) {
              onClosed?.();
            }
          }}
        >
          {children}
        </section>
      </div>
    </PaneShell>
  );
}

// Compatibility export: existing panel consumers share the same shell.
export { PanelShell as SlidePanel };
