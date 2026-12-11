import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEventHandler, type PointerEventHandler, type ReactNode, type Ref, type UIEventHandler } from "react";
import { AppIcon, type AppIconName } from "../icon";
import { SkeletonLine, SkeletonStatus, PanelButton, PanelHeader, useSidebarHeaderSlot } from "../panel";
import { useSoftScrollEdges, type EdgeSelectors } from "../scroll";

const conversationScrollEdges: EdgeSelectors = {
  body: ".conv-body",
  top: ".conv-header",
  bottom: ".conv-composer",
};
import { QuotationTextPreview } from "../quotation";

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
  onPointerDown,
  leading,
  trailing,
  title,
}: {
  headerRef?: Ref<HTMLElement>;
  onPointerDown?: PointerEventHandler<HTMLElement>;
  leading?: ReactNode;
  trailing?: ReactNode;
  title?: ReactNode;
}) {
  const sidebarHeader = useSidebarHeaderSlot();
  return (
    <PanelHeader layout="search" headerRef={sidebarHeader ? undefined : headerRef} className="conv-header" onPointerDown={onPointerDown}
      leading={leading} trailing={trailing} onClick={(event) => { if (event.target instanceof Element && event.target.closest(".plato-panel-header__trailing")) event.stopPropagation(); }}>{title}</PanelHeader>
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
  const [open, setOpen] = useState(false);
  const [hoveredModel, setHoveredModel] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const inactive = disabled || loading || !options.length;
  const expanded = open && !inactive;
  const selected = options.find(option => option.id === value);
  const orderedOptions = selected ? [selected, ...options.filter(option => option.id !== selected.id)] : options;
  const highlightedModel = orderedOptions.some(option => option.id === hoveredModel)
    ? hoveredModel : orderedOptions[0]?.id;
  const label = loading ? loadingLabel : selected?.label;

  if (inactive && open) setOpen(false);
  if (!expanded && hoveredModel !== null) setHoveredModel(null);

  useEffect(() => {
    if (!expanded) return;
    const owner = root.current;
    const menu = owner?.querySelector<HTMLElement>("[role=listbox]");
    (menu?.querySelector<HTMLElement>("[aria-selected=true]") ?? menu?.querySelector<HTMLElement>("[role=option]"))?.focus();
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !owner?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [expanded]);

  function close(restoreFocus = true) {
    setOpen(false);
    setHoveredModel(null);
    if (restoreFocus) trigger.current?.focus();
  }

  if (loading && !loadingLabel) return <span className="conv-model-select conv-model-select--skeleton"><SkeletonStatus label="Loading models" /><SkeletonLine width="10ch" /></span>;
  return (
    <div ref={root} className="conv-model-picker" onClick={event => event.stopPropagation()}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => {
        if (event.key === "Escape" && expanded) {
          event.preventDefault(); event.stopPropagation(); close(); return;
        }
        if (!expanded && !inactive && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault(); setOpen(true); return;
        }
        if (!expanded || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        const items = Array.from(root.current?.querySelectorAll<HTMLButtonElement>("[role=option]") ?? []);
        if (!items.length) return;
        event.preventDefault(); event.stopPropagation();
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
          (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }}>
      <span className="conv-model-picker__measure" aria-hidden="true">
        {(options.length ? options : [{ id: value, label: label ?? "Model" }]).map(option => <span key={option.id}>{option.label}</span>)}
      </span>
      <button ref={trigger} type="button" className="conv-model-select conv-model-picker__trigger"
        disabled={inactive} aria-label={`Conversation model: ${label ?? "Model"}`} aria-haspopup="listbox"
        aria-expanded={expanded} aria-controls={expanded ? menuId : undefined} tabIndex={expanded ? -1 : undefined}
        onClick={() => setOpen(current => !current)}>
        <AppIcon name="model" size={16} />
        <span>{label ?? "Model"}</span>
      </button>
      {expanded && <div id={menuId} className="conv-model-select conv-model-picker__menu" role="listbox" aria-label="Conversation model"
        onPointerLeave={() => setHoveredModel(null)}>
        {orderedOptions.map(option => <button key={option.id} type="button" role="option" aria-selected={option.id === value}
          data-highlighted={option.id === highlightedModel}
          onPointerEnter={event => { if (event.pointerType !== "touch") setHoveredModel(option.id); }}
          onPointerLeave={() => setHoveredModel(current => current === option.id ? null : current)}
          tabIndex={-1} className="conv-model-picker__option" onClick={() => { close(); if (option.id !== value) onChange(option.id); }}>
          <span className="conv-model-picker__check">{option.id === value && <AppIcon name="check" size={13} />}</span>
          <span>{option.label}</span>
        </button>)}
      </div>}
    </div>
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
          <QuotationTextPreview key={quote} text={quote} />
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
