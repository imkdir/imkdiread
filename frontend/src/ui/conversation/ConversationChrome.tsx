import { useRef, type CSSProperties, type MouseEventHandler, type ReactNode, type Ref, type UIEventHandler } from "react";
import { type AppIconName } from "../../components/AppIcon";
import { SkeletonLine, SkeletonStatus, PanelButton, PanelHeader } from "../panel";
import { conversationScrollEdges, useSoftScrollEdges } from "../scroll/useSoftScrollEdges";
import { DropCap } from "../typography/DropCap";

export type ConversationPresentation = "standalone" | "bookmark";

export function ConversationSurface({
  className,
  presentation = "standalone",
  onClick,
  children,
}: {
  className?: string;
  presentation?: ConversationPresentation;
  onClick?: MouseEventHandler<HTMLDivElement>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useSoftScrollEdges(ref, conversationScrollEdges);
  return (
    <div ref={ref} className={["conv-surface", `conv-surface--${presentation}`, className].filter(Boolean).join(" ")} onClick={onClick}>
      {children}
    </div>
  );
}

export function ConversationHeader({
  headerRef,
  leading,
  trailing,
}: {
  headerRef?: Ref<HTMLElement>;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <PanelHeader layout="search" headerRef={headerRef} className="conv-header"
      trailing={trailing} onClick={(event) => { if (event.target instanceof Element && event.target.closest(".plato-panel-header__trailing")) event.stopPropagation(); }}>{leading}</PanelHeader>
  );
}

export interface ConversationModelOption {
  id: string;
  label: string;
}

export function ConversationModelSelect({
  value,
  options,
  loading = false,
  loadingLabel,
  disabled = false,
  onChange,
}: {
  value: string;
  options: ConversationModelOption[];
  loading?: boolean;
  loadingLabel?: string;
  disabled?: boolean;
  onChange: (modelId: string) => void;
}) {
  if (loading && !loadingLabel) return <span className="conv-model-select conv-model-select--skeleton"><SkeletonStatus label="Loading models" /><SkeletonLine width="10ch" /></span>;
  return (
    <select
      value={value}
      disabled={disabled || loading}
      className="conv-model-select"
      aria-label="Conversation model"
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onChange(event.target.value)}
    >
      {(loading ? [] : options).map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
      {loading && <option value={value}>{loadingLabel}</option>}
    </select>
  );
}

export function ConversationHeaderAction({
  icon,
  label,
  title = label,
  disabled = false,
  danger = false,
  onClick,
}: {
  icon: AppIconName;
  label: string;
  title?: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <PanelButton variant="icon" tone={danger ? "danger" : "default"} className="conv-header__action" icon={icon} iconSize={16} onClick={onClick}
      disabled={disabled} aria-label={label} title={title} />
  );
}

export function ConversationBody({
  bodyRef,
  topInset,
  bottomInset,
  onScroll,
  obscured = false,
  children,
}: {
  bodyRef?: Ref<HTMLDivElement>;
  topInset: number;
  bottomInset: number;
  onScroll?: UIEventHandler<HTMLDivElement>;
  obscured?: boolean;
  children: ReactNode;
}) {
  const style: CSSProperties = {
    paddingTop: `${topInset}px`,
    paddingBottom: `${bottomInset}px`,
  };
  return (
    <div ref={bodyRef} className={`conv-body${obscured ? " conv-body--obscured" : ""}`} aria-hidden={obscured || undefined} inert={obscured || undefined} onScroll={onScroll} style={style}>
      {children}
    </div>
  );
}

export function ConversationScrollPill({
  bottomOffset,
  label = "New replies below",
  onClick,
}: {
  bottomOffset: number;
  label?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="conv-scroll-pill"
      style={{ bottom: `${bottomOffset}px` }}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      {label}
    </button>
  );
}

export function ConversationPlaceholder({
  fill = false,
  quote,
  actionLabel,
  onAction,
  fallback,
  children,
}: {
  fill?: boolean;
  quote?: string;
  actionLabel?: string;
  onAction?: () => void;
  fallback?: ReactNode;
  children?: ReactNode;
}) {
  const classes = ["conv-placeholder", fill && "conv-placeholder--fill"].filter(Boolean).join(" ");

  if (children !== undefined) {
    return <div className={classes}>{children}</div>;
  }

  return (
    <div className={classes}>
      {quote ? (
        <div className="conv-quote-preview reader-quote-preview-width">
          <blockquote key={quote} className="reader-prose reader-quote-preview">
            <DropCap text={quote} />
          </blockquote>
          {actionLabel && onAction && (
            <div className="conv-quote-preview__action">
              <PanelButton variant="bordered" size="sm" onClick={onAction}>
                {actionLabel}
              </PanelButton>
            </div>
          )}
        </div>
      ) : (
        fallback ?? null
      )}
    </div>
  );
}
