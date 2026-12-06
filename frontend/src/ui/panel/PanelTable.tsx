import type { ReactNode } from "react";
import { AppIcon, type AppIconName } from "../../components/AppIcon";
import { PanelButton, type PanelButtonProps } from "./PanelControls";

function isAppIconName(icon: AppIconName | ReactNode): icon is AppIconName {
  return typeof icon === "string";
}

export function PanelSection({
  className,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  children,
}: {
  className?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={["plato-panel-section", className].filter(Boolean).join(" ")}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
    >
      {children}
    </section>
  );
}

export function PanelSectionTitle({
  as = "h3",
  id,
  "aria-label": ariaLabel,
  className,
  children,
}: {
  as?: "h3" | "h4";
  id?: string;
  "aria-label"?: string;
  className?: string;
  children: ReactNode;
}) {
  const classes = ["plato-section-header__title", className].filter(Boolean).join(" ");
  if (as === "h4") return <h4 id={id} aria-label={ariaLabel} className={classes}>{children}</h4>;
  return <h3 id={id} aria-label={ariaLabel} className={classes}>{children}</h3>;
}

export function PanelSectionAction({
  variant = "borderless",
  size = "sm",
  className,
  ...rest
}: PanelButtonProps) {
  return (
    <PanelButton
      variant={variant}
      size={size}
      className={["plato-section-header__action", className].filter(Boolean).join(" ")}
      {...rest}
    />
  );
}

export function PanelSectionHeader({
  title,
  titleId,
  titleLabel,
  action,
  className,
}: {
  title: ReactNode;
  titleId?: string;
  titleLabel?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={["plato-section-header", className].filter(Boolean).join(" ")}>
      <PanelSectionTitle id={titleId} aria-label={titleLabel}>{title}</PanelSectionTitle>
      {action}
    </div>
  );
}

export function PanelGroupedTable({
  className,
  busy,
  children,
}: {
  className?: string;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={["plato-grouped-table", className].filter(Boolean).join(" ")} aria-busy={busy || undefined}>
      {children}
    </div>
  );
}

export function PanelTableCellAction({
  variant,
  size = "sm",
  className,
  children,
  ...rest
}: PanelButtonProps) {
  const resolvedVariant = variant ?? (rest.icon && children === undefined ? "icon" : "borderless");
  return (
    <PanelButton
      variant={resolvedVariant}
      size={size}
      className={["plato-table-cell__action", className].filter(Boolean).join(" ")}
      {...rest}
    >
      {children}
    </PanelButton>
  );
}

export function PanelTableCell({
  layout = "inline",
  icon,
  iconSize = 18,
  title,
  subtitle,
  subtitleLabel,
  subtitleTone = "muted",
  subtitleVariant = "plain",
  actions,
  disclosure = false,
  onClick,
  disabled,
  "aria-pressed": ariaPressed,
  switchChecked,
  className,
}: {
  layout?: "inline" | "stack";
  icon?: AppIconName | ReactNode;
  iconSize?: number;
  title: ReactNode;
  subtitle?: ReactNode;
  subtitleLabel?: string;
  subtitleTone?: "muted" | "danger";
  subtitleVariant?: "plain" | "capsule";
  actions?: ReactNode;
  disclosure?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  "aria-pressed"?: boolean;
  switchChecked?: boolean;
  className?: string;
}) {
  const interactive = Boolean(onClick);
  const classes = [
    "plato-table-cell",
    `plato-table-cell--${layout}`,
    interactive && "plato-table-cell--interactive",
    className,
  ].filter(Boolean).join(" ");

  const leadingIcon = icon ? (
    <span className="plato-table-cell__icon">
      {isAppIconName(icon) ? <AppIcon name={icon} size={iconSize} /> : icon}
    </span>
  ) : null;

  const subtitleClass = [
    "plato-table-cell__subtitle",
    subtitleTone === "danger" && "plato-table-cell__subtitle--danger",
    subtitleVariant === "capsule" && "plato-table-cell__subtitle--capsule",
  ].filter(Boolean).join(" ");

  const trailingActions = disclosure ? <>{actions}<span className="plato-table-cell__disclosure" aria-hidden="true"><AppIcon name="chevron-forward" size={16} /></span></> : actions;
  const content = layout === "stack" ? (
    <>
      {leadingIcon}
      <div className="plato-table-cell__stack">
        <span className="plato-table-cell__title">{title}</span>
        {subtitle !== undefined && subtitle !== null && subtitle !== "" && (
          <span className={subtitleClass} aria-label={subtitleLabel}>{subtitle}</span>
        )}
      </div>
      {trailingActions && <div className="plato-table-cell__actions">{trailingActions}</div>}
    </>
  ) : (
    <>
      {leadingIcon}
      <span className="plato-table-cell__title">{title}</span>
      {(subtitle !== undefined && subtitle !== null && subtitle !== "") || trailingActions ? (
        <div className="plato-table-cell__trailing">
          {subtitle !== undefined && subtitle !== null && subtitle !== "" && (
            <span className={subtitleClass} aria-label={subtitleLabel}>{subtitle}</span>
          )}
          {trailingActions}
        </div>
      ) : null}
    </>
  );

  if (onClick) {
    return (
      <button type="button" className={classes} disabled={disabled} role={switchChecked !== undefined ? "switch" : undefined} aria-checked={switchChecked} aria-pressed={switchChecked === undefined ? ariaPressed : undefined} onClick={onClick}>
        {content}
      </button>
    );
  }

  return <div className={classes}>{content}</div>;
}

export function PanelPlaceholderCell({
  icon,
  iconSize = 16,
  tone = "muted",
  role,
  className,
  children,
}: {
  icon?: AppIconName | ReactNode;
  iconSize?: number;
  tone?: "muted" | "danger";
  role?: "status" | "alert";
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={role}
      className={[
        "plato-placeholder-cell",
        tone === "danger" && "plato-placeholder-cell--danger",
        className,
      ].filter(Boolean).join(" ")}
    >
      {icon && (
        <span className="plato-placeholder-cell__icon">
          {isAppIconName(icon) ? <AppIcon name={icon} size={iconSize} /> : icon}
        </span>
      )}
      <span>{children}</span>
    </div>
  );
}
