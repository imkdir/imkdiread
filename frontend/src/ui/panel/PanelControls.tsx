import { useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { AppIcon, type AppIconName } from "../icon";

export type PanelButtonVariant = "borderless" | "bordered" | "text" | "icon";

export interface PanelButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PanelButtonVariant;
  size?: "sm" | "md";
  tone?: "default" | "accent" | "danger";
  shape?: "rounded" | "pill";
  bordered?: boolean;
  loading?: boolean;
  icon?: AppIconName;
  iconSize?: number;
  children?: ReactNode;
}

export function PanelButton({
  variant = "borderless",
  size = "md",
  tone = "default",
  shape = "rounded",
  bordered = false,
  loading = false,
  disabled,
  onClick,
  "aria-busy": ariaBusy,
  icon,
  iconSize,
  type = "button",
  className,
  children,
  ...rest
}: PanelButtonProps) {
  const classes = [
    "plato-btn",
    `plato-btn--${variant}`,
    `plato-btn--size-${size}`,
    tone !== "default" && `plato-btn--tone-${tone}`,
    shape === "pill" && "plato-btn--shape-pill",
    variant === "icon" && bordered && "plato-btn--bordered",
    loading && "plato-btn--loading",
    className,
  ].filter(Boolean).join(" ");

  const resolvedIconSize = iconSize ?? (size === "sm" ? 16 : 18);
  const activity = loading && <span className="plato-btn__activity" style={{ width: `calc(${resolvedIconSize}px - var(--panel-activity-size-reduction, 0px))`, height: `calc(${resolvedIconSize}px - var(--panel-activity-size-reduction, 0px))` }} aria-hidden="true" />;
  const labelActivity = loading && !icon && variant !== "icon" && typeof children === "string";

  return (
    <button type={type} className={classes} {...rest} disabled={disabled || loading} aria-busy={loading || ariaBusy} onClick={event => {
      if (loading || disabled) { event.preventDefault(); return; }
      onClick?.(event);
    }}>
      {icon ? (loading ? <span className="plato-btn__activity-slot">
        <AppIcon name={icon} size={resolvedIconSize} style={{ visibility: "hidden" }} />
        {activity}
      </span> : <AppIcon name={icon} size={resolvedIconSize} />) : !labelActivity && activity}
      {labelActivity ? <span className="plato-btn__activity-slot"><span className="plato-btn__activity-label">{children}</span>{activity}</span> : children}
    </button>
  );
}

export function PanelSelectionMark({ className }: { className?: string }) {
  return (
    <svg
      className={["plato-selection-mark", className].filter(Boolean).join(" ")}
      viewBox="0 0 18 18"
      width="18"
      height="18"
      aria-hidden="true"
    >
      <path d="M4 9.5 7.3 13 14 5" fill="none" stroke="currentColor" strokeWidth="3pt"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// React state disables controls on render; the ref closes the gap before
// that render, including repeated form submissions from the keyboard.
// eslint-disable-next-line react-refresh/only-export-components
export function usePanelSubmission() {
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  function beginSaving() {
    if (busy.current) return false;
    busy.current = true;
    setSaving(true);
    return true;
  }
  function endSaving() {
    busy.current = false;
    setSaving(false);
  }
  return { saving, beginSaving, endSaving };
}

export interface PanelNavButtonProps extends Omit<PanelButtonProps, "variant" | "children"> {
  direction?: "back" | "close" | "save";
  icon?: AppIconName;
}

export function PanelNavButton({
  direction = "back",
  title = direction === "save" ? "Save" : direction === "close" ? "Close" : "Back",
  icon,
  bordered = true,
  size = "md",
  className,
  ...rest
}: PanelNavButtonProps) {
  const defaultIcon: AppIconName = direction === "save" ? "check" : direction === "close" ? "close" : "chevron-backward";
  return (
    <PanelButton
      variant="icon"
      bordered={bordered}
      size={size}
      icon={icon ?? defaultIcon}
      iconSize={direction === "save" ? 20 : 21}
      title={title}
      className={["plato-panel-nav-btn", className].filter(Boolean).join(" ")}
      {...rest}
    />
  );
}

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  icon?: AppIconName;
  iconSize?: number;
}

export function PanelSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "sm",
  fitContent = false,
  inset = "default",
  className,
  "aria-label": ariaLabel,
}: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  "aria-label": string;
  size?: "sm" | "md";
  fitContent?: boolean;
  inset?: "default" | "roomy";
  className?: string;
}) {
  return (
    <div
      className={[
        "plato-segmented",
        `plato-segmented--size-${size}`,
        fitContent && "plato-segmented--fit-content",
        inset === "roomy" && "plato-segmented--roomy-inset",
        className,
      ].filter(Boolean).join(" ")}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const iconOnly = Boolean(option.icon);
        return (
          <button
            key={option.value}
            type="button"
            className="plato-segmented__option"
            aria-label={option.label}
            title={option.label}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.icon ? <AppIcon name={option.icon} size={option.iconSize ?? 16} /> : null}
            {!iconOnly && <span>{option.label}</span>}
          </button>
        );
      })}
    </div>
  );
}

export interface RotationFilterOption<T extends string = string> {
  id: T;
  label: string;
  icon: AppIconName;
  iconSize?: number;
  tint?: string;
}

export interface RotationFilterOverride {
  active: boolean;
  icon: AppIconName;
  iconSize?: number;
  label: string;
  title?: string;
  onClick: () => void;
}

export function PanelRotationFilter<T extends string>({
  options,
  value,
  onChange,
  labelPrefix = "Filter",
  override,
  className,
}: {
  options: ReadonlyArray<RotationFilterOption<T>>;
  value: T;
  onChange: (nextValue: T) => void;
  labelPrefix?: string;
  override?: RotationFilterOverride;
  className?: string;
}) {
  const activeIndex = Math.max(0, options.findIndex((option) => option.id === value));
  const current = options[activeIndex] ?? options[0];
  const nextIndex = (activeIndex + 1) % options.length;
  const previousIndex = (activeIndex + options.length - 1) % options.length;
  const next = options[nextIndex] ?? current;
  const isOverride = Boolean(override?.active);

  return (
    <button
      type="button"
      className={["plato-rotation-filter", className].filter(Boolean).join(" ")}
      data-filter={isOverride ? "override" : current.id}
      data-active-index={activeIndex}
      data-override={isOverride ? "true" : undefined}
      aria-label={isOverride && override
        ? override.label
        : `${labelPrefix}: ${current.label}`}
      title={isOverride && override
        ? (override.title ?? override.label)
        : current.label}
      onClick={isOverride && override ? override.onClick : () => onChange(next.id)}
    >
      {isOverride && override ? (
        <AppIcon
          className="plato-rotation-filter__glyph"
          data-glyph="override"
          name={override.icon}
          size={override.iconSize ?? 26}
        />
      ) : (
        options.map(({ id, icon, iconSize, tint }, index) => (
          <AppIcon
            key={id}
            className="plato-rotation-filter__glyph"
            data-glyph={index === activeIndex ? "current" : index === previousIndex ? "previous" : undefined}
            name={icon}
            size={iconSize ?? 24}
            style={tint ? { color: tint } : undefined}
          />
        ))
      )}
    </button>
  );
}

export function PanelInlineEdit({
  value,
  placeholder,
  "aria-label": ariaLabel,
  maxLength,
  disabled = false,
  align = "start",
  onSave,
  className,
}: {
  value: string;
  placeholder: string;
  "aria-label": string;
  maxLength?: number;
  disabled?: boolean;
  align?: "start" | "center";
  onSave: (nextValue: string) => void | Promise<void>;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const cancelledRef = useRef(false);

  if (editing) {
    return (
      <input
        type="text"
        autoFocus
        className={[
          "plato-inline-edit",
          "plato-inline-edit--editing",
          `plato-inline-edit--align-${align}`,
          className,
        ].filter(Boolean).join(" ")}
        value={draft}
        placeholder={placeholder}
        aria-label={ariaLabel}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancelledRef.current = true;
            setDraft(value);
            setEditing(false);
          }
        }}
        onBlur={() => {
          const cancelled = cancelledRef.current;
          cancelledRef.current = false;
          setEditing(false);
          if (cancelled) return;
          const next = draft.trim();
          if (next !== value.trim()) {
            void onSave(next);
          }
        }}
      />
    );
  }

  return (
    <button
      type="button"
      className={[
        "plato-inline-edit",
        "plato-inline-edit--resting",
        `plato-inline-edit--align-${align}`,
        !value && "is-empty",
        className,
      ].filter(Boolean).join(" ")}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        cancelledRef.current = false;
        setDraft(value);
        setEditing(true);
      }}
    >
      {value || placeholder}
    </button>
  );
}

export function PanelImageUpload({
  url,
  accept = "image/png,image/jpeg,image/webp",
  "aria-label": ariaLabel,
  title,
  shape = "cover",
  placeholderIcon = "photo",
  placeholderSize = 28,
  loading = false,
  disabled = false,
  onSelect,
  className,
}: {
  url?: string;
  accept?: string;
  "aria-label": string;
  title?: string;
  shape?: "cover" | "square" | "circle";
  placeholderIcon?: AppIconName;
  placeholderSize?: number;
  loading?: boolean;
  disabled?: boolean;
  onSelect: (file: File) => void;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const failed = Boolean(url && failedUrl === url);
  const hasPreview = Boolean(url && !failed);

  return (
    <label
      className={[
        "plato-image-upload",
        `plato-image-upload--${shape}`,
        (disabled || loading) && "is-disabled",
        className,
      ].filter(Boolean).join(" ")}
      title={title}
    >
      {loading ? <span className="plato-image-upload__placeholder"><span className="plato-btn__activity" style={{ width: placeholderSize, height: placeholderSize }} aria-hidden="true" /></span> : hasPreview ? (
        <>
          <img
            src={url}
            alt=""
            className="plato-image-upload__preview"
            onError={() => setFailedUrl(url)}
          />
          <span className="plato-image-upload__overlay" aria-hidden="true">
            <AppIcon name={placeholderIcon} size={22} />
          </span>
        </>
      ) : (
        <span className="plato-image-upload__placeholder" aria-hidden="true">
          <AppIcon name={placeholderIcon} size={placeholderSize} />
        </span>
      )}
      <input
        type="file"
        className="plato-image-upload__input"
        accept={accept}
        aria-label={ariaLabel}
        aria-busy={loading}
        disabled={disabled || loading}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) onSelect(file);
        }}
      />
    </label>
  );
}

export function PanelSwitch({
  checked,
  onToggle,
  label,
  decorative = false,
  className,
}: {
  checked: boolean;
  onToggle?: () => void;
  label?: string;
  decorative?: boolean;
  className?: string;
}) {
  const classes = ["plato-switch", className].filter(Boolean).join(" ");
  if (decorative) {
    return <span className={classes} data-checked={checked} aria-hidden="true"><span className="plato-switch__thumb" /></span>;
  }
  return (
    <button type="button" role="switch" className={classes} aria-label={label} aria-checked={checked} data-checked={checked} onClick={onToggle}>
      <span className="plato-switch__thumb" />
    </button>
  );
}

export function PanelStepper({
  label,
  decreaseLabel,
  increaseLabel,
  canDecrease,
  canIncrease,
  onDecrease,
  onIncrease,
}: {
  label: string;
  decreaseLabel: string;
  increaseLabel: string;
  canDecrease: boolean;
  canIncrease: boolean;
  onDecrease: () => void;
  onIncrease: () => void;
}) {
  return (
    <div className="plato-stepper" role="group" aria-label={label}>
      <button type="button" aria-label={decreaseLabel} disabled={!canDecrease} onClick={onDecrease}>−</button>
      <button type="button" aria-label={increaseLabel} disabled={!canIncrease} onClick={onIncrease}>+</button>
    </div>
  );
}
