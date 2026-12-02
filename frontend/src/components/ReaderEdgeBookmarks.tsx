import { useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { useReaderSlideTiming } from "../hooks/useReaderSlideTiming";
import { AppIcon, type AppIconName } from "./AppIcon";
import "./ReaderEdgeBookmarks.css";

const bookmarkLabels = {
  menu: "Book menu",
  conversation: "Conversations",
  quotes: "Quotes",
  search: "Search Library",
  inbox: "Inbox",
  dictionary: "Dictionary",
  "reading-focus": "Focus Guide",
};

type BookmarkKind = keyof typeof bookmarkLabels;
const bookmarkIcons: Record<BookmarkKind, AppIconName> = {
  menu: "book-open",
  conversation: "conversation",
  quotes: "quotation",
  search: "search",
  inbox: "inbox",
  dictionary: "dictionary",
  "reading-focus": "focus",
};

let activeBookmark: (() => void) | undefined;

function openBookmark(close: () => void) {
  activeBookmark?.();
  activeBookmark = close;

  return () => {
    if (activeBookmark === close) activeBookmark = undefined;
  };
}

export function ReaderSlidePanel({
  kind,
  label = bookmarkLabels[kind],
  icon = bookmarkIcons[kind],
  mode,
  onToggle,
  onClose,
  panelRef,
  hasUnread,
  className,
  children,
}: {
  kind: BookmarkKind;
  label?: string;
  icon?: AppIconName;
  mode: "inline" | "open" | "closed";
  onToggle: () => void;
  onClose?: () => void;
  panelRef?: Ref<HTMLElement>;
  hasUnread?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const inline = mode === "inline";
  const closed = mode === "closed";
  const slideRef = useReaderSlideTiming<HTMLDivElement>();
  return (
    <div
      ref={slideRef}
      className={[
        inline ? "detail-quotes-workspace" : `reader-slide reader-edge-panel reader-edge-panel--${kind}`,
        closed && "drawer-closed",
        className,
      ].filter(Boolean).join(" ")}
    >
      {!inline && <ReaderEdgeBookmark kind={kind} label={label} icon={icon} isOpen={!closed} onToggle={onToggle} onClose={onClose} hasUnread={hasUnread} />}
      <div className="reader-slide__track">
        <section
          id={`reader-${kind}-panel`}
          ref={panelRef}
          aria-label={label}
          tabIndex={-1}
          className="reader-slide__content"
          inert={closed}
        >
          {children}
        </section>
      </div>
    </div>
  );
}

export function ReaderEdgeBookmark({
  kind,
  label = bookmarkLabels[kind],
  icon = bookmarkIcons[kind],
  isOpen,
  onToggle,
  onClose,
  hasUnread,
}: {
  kind: BookmarkKind;
  label?: string;
  icon?: AppIconName;
  isOpen: boolean;
  onToggle: () => void;
  onClose?: () => void;
  hasUnread?: boolean;
}) {
  const isGuide = kind === "reading-focus";
  const closeRef = useRef(onClose ?? onToggle);

  useLayoutEffect(() => {
    closeRef.current = onClose ?? onToggle;
  }, [onClose, onToggle]);

  useLayoutEffect(() => {
    if (isOpen && !isGuide) return openBookmark(() => closeRef.current());
  }, [isOpen, isGuide]);
  return (
    <button
      type="button"
      id={`reader-${kind}-bookmark`}
      className={`detail-action-drawer-handle reader-edge-bookmark--${kind}`}
      aria-label={hasUnread ? label + " (unread notifications)" : label}
      title={label}
      aria-expanded={isGuide ? undefined : isOpen}
      aria-pressed={isGuide ? isOpen : undefined}
      aria-controls={`reader-${kind}-panel`}
      onClick={onToggle}
    >
      <span className="reader-edge-bookmark__icon">
        <AppIcon name={icon} size={19} />
        {hasUnread && <span className="reader-edge-bookmark__unread" aria-hidden="true" />}
      </span>
    </button>
  );
}
