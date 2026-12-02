import type { FormHTMLAttributes, HTMLAttributes, ReactNode, Ref } from "react";

type PanelSurfaceBaseProps = {
  scroll?: "none" | "surface";
  className?: string;
  children: ReactNode;
};

type PanelSurfaceDivProps = PanelSurfaceBaseProps & {
  as?: "div" | "section";
} & Omit<HTMLAttributes<HTMLDivElement>, keyof PanelSurfaceBaseProps>;

type PanelSurfaceFormProps = PanelSurfaceBaseProps & {
  as: "form";
} & Omit<FormHTMLAttributes<HTMLFormElement>, keyof PanelSurfaceBaseProps>;

export type PanelSurfaceProps = PanelSurfaceDivProps | PanelSurfaceFormProps;

export function PanelSurface(props: PanelSurfaceProps) {
  const { as = "section", scroll = "none", className, children, ...rest } = props;
  const classes = [
    "plato-panel-surface",
    scroll === "surface" && "plato-panel-surface--scroll",
    className,
  ].filter(Boolean).join(" ");

  if (as === "form") {
    return <form className={classes} {...(rest as FormHTMLAttributes<HTMLFormElement>)}>{children}</form>;
  }

  if (as === "div") {
    return <div className={classes} {...(rest as HTMLAttributes<HTMLDivElement>)}>{children}</div>;
  }

  return <section className={classes} {...(rest as HTMLAttributes<HTMLElement>)}>{children}</section>;
}

export function PanelHeaderTitle({
  as = "h2",
  className,
  children,
}: {
  as?: "h1" | "h2" | "h3";
  className?: string;
  children: ReactNode;
}) {
  const classes = ["plato-panel-header__title", className].filter(Boolean).join(" ");
  if (as === "h1") return <h1 className={classes}>{children}</h1>;
  if (as === "h3") return <h3 className={classes}>{children}</h3>;
  return <h2 className={classes}>{children}</h2>;
}

export function PanelHeader({
  layout = "bar",
  title,
  leading,
  trailing,
  bordered = false,
  className,
  children,
}: {
  layout?: "bar" | "search";
  title?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  bordered?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const classes = [
    "plato-panel-header",
    `plato-panel-header--${layout}`,
    bordered && "plato-panel-header--bordered",
    className,
  ].filter(Boolean).join(" ");

  if (layout === "search") {
    return <header className={classes}>{children}</header>;
  }

  return (
    <header className={classes}>
      <div className="plato-panel-header__leading">{leading}</div>
      <div className="plato-panel-header__center">
        {children ?? (title !== undefined && title !== null ? <PanelHeaderTitle>{title}</PanelHeaderTitle> : null)}
      </div>
      <div className="plato-panel-header__trailing">{trailing}</div>
    </header>
  );
}

export function PanelBody({
  flush = false,
  gap = "lg",
  className,
  bodyRef,
  children,
}: {
  flush?: boolean;
  gap?: "sm" | "md" | "lg";
  className?: string;
  bodyRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div
      ref={bodyRef}
      className={[
        "plato-panel-body",
        `plato-panel-body--gap-${gap}`,
        flush && "plato-panel-body--flush",
        className,
      ].filter(Boolean).join(" ")}
    >
      {children}
    </div>
  );
}

export function PanelFooter({
  leading,
  trailing,
  bordered = false,
  className,
  children,
}: {
  leading?: ReactNode;
  trailing?: ReactNode;
  bordered?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const classes = [
    "plato-panel-footer",
    bordered && "plato-panel-footer--bordered",
    className,
  ].filter(Boolean).join(" ");

  if (children !== undefined) {
    return <footer className={classes}>{children}</footer>;
  }

  return (
    <footer className={classes}>
      {leading ? <div className="plato-panel-footer__leading">{leading}</div> : <span />}
      {trailing && <div className="plato-panel-footer__trailing">{trailing}</div>}
    </footer>
  );
}
