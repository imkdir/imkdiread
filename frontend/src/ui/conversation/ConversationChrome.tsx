import { useRef, useState, type CSSProperties, type MouseEventHandler, type PointerEventHandler, type ReactNode, type Ref, type UIEventHandler } from "react";
import type { AppIconName } from "../icon";
import { PanelButton, PanelHeader, useSidebarHeaderSlot } from "../panel";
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
  intro,
  fallback,
  children,
}: {
  fill?: boolean;
  quote?: string;
  actionLabel?: string;
  onAction?: () => void;
  intro?: ReactNode;
  fallback?: ReactNode;
  children?: ReactNode;
}) {
  const classes = ["conv-placeholder", fill && "conv-placeholder--fill", intro && "conv-placeholder--with-intro"].filter(Boolean).join(" ");

  if (children !== undefined) {
    return <div className={classes}>{children}</div>;
  }

  return (
    <div className={classes}>
      {intro}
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

export function ConversationWorkPlaceholder({ title, subtitle, artworkUrl, upload }: {
  title: string;
  subtitle?: string;
  artworkUrl?: string;
  upload?: { pending: boolean; error: string; onSelect: (file: File) => void };
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  return <div className="conv-publication" dir="auto">
    {artworkUrl && failedUrl !== artworkUrl && <img className="conv-publication__artwork" src={artworkUrl}
      alt="" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedUrl(artworkUrl)} />}
    <strong>{title}</strong>
    {subtitle && <span className="conv-publication__subtitle">{subtitle}</span>}
    {upload && <>
      <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) upload.onSelect(file);
      }} />
      <PanelButton className="conv-publication__upload" size="sm" icon="photo" loading={upload.pending}
        onClick={() => input.current?.click()}>{upload.pending ? "Uploading artwork…" : artworkUrl ? "Replace artwork" : "Upload artwork"}</PanelButton>
      {upload.error && <small role="alert">{upload.error}</small>}
    </>}
  </div>;
}
