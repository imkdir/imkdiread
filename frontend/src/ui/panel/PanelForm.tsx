import type { FieldsetHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { AppIcon } from "../../components/AppIcon";

export interface PanelTokenItem {
  key: string;
  label: string;
}

export function PanelFormFieldset({
  className,
  children,
  ...rest
}: FieldsetHTMLAttributes<HTMLFieldSetElement>) {
  return (
    <fieldset
      className={["plato-form-fieldset", className].filter(Boolean).join(" ")}
      {...rest}
    >
      {children}
    </fieldset>
  );
}

export function PanelFormField({
  label,
  as = "label",
  action,
  className,
  "aria-label": ariaLabel,
  children,
}: {
  label: ReactNode;
  as?: "label" | "div" | "section";
  action?: ReactNode;
  className?: string;
  "aria-label"?: string;
  children: ReactNode;
}) {
  const classes = ["plato-form-field", className].filter(Boolean).join(" ");
  if (as === "label") {
    return (
      <label className={classes}>
        <span className="plato-form-eyebrow">{label}</span>
        {children}
      </label>
    );
  }

  const header = action ? (
    <div className="plato-form-field__heading">
      <span className="plato-form-eyebrow">{label}</span>
      {action}
    </div>
  ) : (
    <span className="plato-form-eyebrow">{label}</span>
  );

  if (as === "section") {
    return (
      <section className={classes} aria-label={ariaLabel}>
        {header}
        {children}
      </section>
    );
  }

  return (
    <div className={classes} aria-label={ariaLabel}>
      {header}
      {children}
    </div>
  );
}

export function PanelAutoGrowTextarea({
  value,
  className,
  rows = 1,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value"> & { value: string }) {
  return (
    <div className={["plato-form-autogrow", className].filter(Boolean).join(" ")} data-value={value}>
      <textarea rows={rows} value={value} {...rest} />
    </div>
  );
}

export function PanelTokenField({
  items,
  disabled = false,
  addLabel = "Add",
  onRemove,
  onAdd,
}: {
  items: PanelTokenItem[];
  disabled?: boolean;
  addLabel?: string;
  onRemove: (index: number) => void;
  onAdd: () => void;
}) {
  return (
    <div className="plato-token-field">
      <div className="plato-token-field__list">
        {items.map((item, index) => (
          <span key={item.key} className="plato-token">
            <span className="plato-token__label">{item.label}</span>
            <button
              type="button"
              className="plato-token__remove"
              aria-label={`Remove ${item.label}`}
              title={`Remove ${item.label}`}
              disabled={disabled}
              onClick={() => onRemove(index)}
            >
              <AppIcon name="minus-circle" size={14} />
            </button>
          </span>
        ))}
        <button
          type="button"
          className="plato-token plato-token--add"
          disabled={disabled}
          onClick={onAdd}
        >
          <AppIcon name="plus" size={12} />
          <span>{addLabel}</span>
        </button>
      </div>
    </div>
  );
}
