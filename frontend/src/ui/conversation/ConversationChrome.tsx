import type { CSSProperties, MouseEventHandler, ReactNode, Ref, UIEventHandler } from "react";
import { AppIcon, type AppIconName } from "../../components/AppIcon";
import { OpeningWord } from "../../components/OpeningWord";
import { SkeletonLine, SkeletonStatus, PanelButton } from "../panel";

export function ConversationSurface({
  className,
  onClick,
  children,
}: {
  className?: string;
  onClick?: MouseEventHandler<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div className={["conv-surface", className].filter(Boolean).join(" ")} onClick={onClick}>
      {children}
    </div>
  );
}

export function ConversationHeader({
  headerRef,
  leading,
  trailing,
}: {
  headerRef?: Ref<HTMLDivElement>;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <header ref={headerRef} className="conv-header">
      <div className="conv-header__leading">{leading}</div>
      {trailing && (
        <div className="conv-header__actions" onClick={(event) => event.stopPropagation()}>
          {trailing}
        </div>
      )}
    </header>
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
  onClick,
}: {
  icon: AppIconName;
  label: string;
  title?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="conv-header__action"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title}
    >
      <AppIcon name={icon} size={16} />
    </button>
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
            <OpeningWord text={quote} />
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
