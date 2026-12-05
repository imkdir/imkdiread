import { useEffect, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { AppIcon, type AppIconName } from "../../components/AppIcon";
import { usePanelSlideTiming } from "./usePanelSlideTiming";

const bookmarkLabels = {
  menu: "Work Info",
  conversation: "Conversations",
  quotes: "Quotes",
  search: "Library",
  inbox: "Profile",
  dictionary: "Dictionary",
  "reading-focus": "Focus Guide",
} as const;

export type BookmarkKind = keyof typeof bookmarkLabels;
export type PanelSize = "compact" | "standard" | "conversation" | "expanded";
export type SlidePanelMode = "inline" | "open" | "closed";

const bookmarkIcons: Record<BookmarkKind, AppIconName> = {
  menu: "book-open",
  conversation: "conversation",
  quotes: "quotation",
  search: "search",
  inbox: "users",
  dictionary: "dictionary",
  "reading-focus": "focus",
};

const defaultPanelSizes: Record<BookmarkKind, PanelSize> = {
  menu: "compact",
  conversation: "conversation",
  quotes: "standard",
  search: "standard",
  inbox: "standard",
  dictionary: "compact",
  "reading-focus": "compact",
};

let activeBookmark: (() => void) | undefined;

export function closeActiveBookmark() {
  activeBookmark?.();
}

function openBookmark(close: () => void) {
  activeBookmark?.();
  activeBookmark = close;

  return () => {
    if (activeBookmark === close) activeBookmark = undefined;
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
  const iconRef = useRef<HTMLSpanElement>(null);
  const closeRef = useRef(onClose ?? onToggle);

  useLayoutEffect(() => {
    closeRef.current = onClose ?? onToggle;
  }, [onClose, onToggle]);

  useLayoutEffect(() => {
    if (isOpen && !isGuide) return openBookmark(() => closeRef.current());
  }, [isOpen, isGuide]);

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
      aria-expanded={isGuide ? undefined : isOpen}
      aria-pressed={isGuide ? isOpen : undefined}
      aria-controls={`reader-${kind}-panel`}
      onClick={onToggle}
    >
      <span
        ref={iconRef}
        className="plato-bookmark__icon"
        onAnimationEnd={(event) => {
          if (event.currentTarget === event.target) {
            event.currentTarget.classList.remove("is-popping");
          }
        }}
      >
        <AppIcon name={icon} size={19} />
        {hasUnread && <span className="plato-bookmark__unread" aria-hidden="true" />}
      </span>
    </button>
  );
}

export function SlidePanel({
  kind,
  size,
  animateWidth = false,
  label = bookmarkLabels[kind],
  icon = bookmarkIcons[kind],
  mode,
  onToggle,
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
  label?: string;
  icon?: AppIconName;
  mode: SlidePanelMode;
  onToggle: () => void;
  onClose?: () => void;
  onClosed?: () => void;
  panelRef?: Ref<HTMLElement>;
  hasUnread?: boolean;
  popToken?: number;
  className?: string;
  children: ReactNode;
}) {
  const inline = mode === "inline";
  const closed = mode === "closed";
  const resolvedSize = size ?? defaultPanelSizes[kind];
  const slideRef = usePanelSlideTiming<HTMLDivElement>();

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

  return (
    <div
      ref={slideRef}
      className={[
        inline
          ? "detail-quotes-workspace"
          : `plato-slide-panel plato-slide-panel--${kind} plato-slide-panel--size-${resolvedSize}`,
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
            if (closed && event.target === event.currentTarget && event.propertyName === "transform") {
              onClosed?.();
            }
          }}
        >
          {children}
        </section>
      </div>
    </div>
  );
}
