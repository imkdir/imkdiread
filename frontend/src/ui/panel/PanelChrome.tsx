import { useLayoutEffect, useRef, useState, type FormHTMLAttributes, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { useSoftScrollEdges, type EdgeSelectors } from "../scroll";
import { useSidebarHeaderSlot } from "./sidebarSlot";

const panelScrollEdges: EdgeSelectors = {
  body: ".plato-panel-body",
  top: ".plato-panel-header",
  bottom: ".plato-panel-footer",
};

type ChromeVisibility = "always" | "hidden" | "content-hover" | "edge-hover" | "body-hover";

// A layout owns only its immediate chrome. Nested layouts measure independently.
function usePanelInsets(ownerKind: string = "div") {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const measure = () => {
      for (const edge of ["header", "footer"] as const) {
        const chrome = panel.querySelector<HTMLElement>(`:scope > .plato-panel-${edge}`);
        const value = `${chrome?.offsetHeight ?? 0}px`;
        if (panel.style.getPropertyValue(`--panel-${edge}-height-measured`) !== value) {
          panel.style.setProperty(`--panel-${edge}-height-measured`, value);
        }
      }
    };
    const resize = new ResizeObserver(measure);
    const observe = () => {
      resize.disconnect();
      panel.querySelectorAll(":scope > .plato-panel-header, :scope > .plato-panel-footer").forEach(node => resize.observe(node));
      measure();
    };
    const mutation = new MutationObserver(observe);
    mutation.observe(panel, { childList: true });
    observe();
    return () => { mutation.disconnect(); resize.disconnect(); };
  }, [ownerKind]);
  useSoftScrollEdges(ref, panelScrollEdges, ownerKind);
  return ref;
}

export function PanelLayout({ className, children }: { className?: string; children: ReactNode }) {
  const ref = usePanelInsets();
  return <div ref={ref as Ref<HTMLDivElement>} className={["plato-panel-layout", className].filter(Boolean).join(" ")}>{children}</div>;
}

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
  const ref = usePanelInsets(as);
  const classes = [
    "plato-panel-surface",
    scroll !== "surface" && "plato-panel-layout",
    scroll === "surface" && "plato-panel-surface--scroll",
    className,
  ].filter(Boolean).join(" ");

  if (as === "form") {
    return <form ref={ref as Ref<HTMLFormElement>} className={classes} {...(rest as FormHTMLAttributes<HTMLFormElement>)}>{children}</form>;
  }

  if (as === "div") {
    return <div ref={ref as Ref<HTMLDivElement>} className={classes} {...(rest as HTMLAttributes<HTMLDivElement>)}>{children}</div>;
  }

  return <section ref={ref} className={classes} {...(rest as HTMLAttributes<HTMLElement>)}>{children}</section>;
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
  visibility = "always",
  className,
  headerRef,
  children,
  ...attributes
}: {
  layout?: "bar" | "search";
  headerRef?: Ref<HTMLElement>;
  title?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  bordered?: boolean;
  visibility?: ChromeVisibility;
  className?: string;
  children?: ReactNode;
} & Pick<HTMLAttributes<HTMLElement>, "onPointerDown" | "onClick">) {
  const sidebarHeader = useSidebarHeaderSlot();
  const classes = [
    "plato-panel-header",
    `plato-panel-header--${layout}`,
    bordered && "plato-panel-header--bordered",
    sidebarHeader && "plato-panel-header--sidebar",
    className,
  ].filter(Boolean).join(" ");

  const header = (
    <header
      ref={headerRef}
      data-pane-drag-header=""
      className={classes}
      data-visibility={visibility}
      data-sidebar-kind={sidebarHeader?.kind}
      data-sidebar-state={sidebarHeader?.state}
      hidden={visibility === "hidden" || sidebarHeader?.state === "closed"}
      inert={sidebarHeader ? sidebarHeader.state !== "open" : undefined}
      {...attributes}
    >
      <div className="plato-panel-header__leading" data-empty={!leading || undefined}>{leading}</div>
      <div className="plato-panel-header__center">
        {children ?? (title !== undefined && title !== null ? <PanelHeaderTitle>{title}</PanelHeaderTitle> : null)}
      </div>
      <div className="plato-panel-header__trailing" data-empty={!trailing || undefined}>{trailing}</div>
    </header>
  );

  return sidebarHeader ? createPortal(header, sidebarHeader.target) : header;
}

export function PanelIssue({ message, action, onDismiss, topInset, dismissible = true }: { message: string; action?: ReactNode; onDismiss?: () => void; topInset?: number; dismissible?: boolean }) {
  const [dismissed, setDismissed] = useState<string>();
  if (!message || dismissed === message) return null;
  return <aside className="plato-panel-issue" data-panel-capture-exclude style={topInset === undefined ? undefined : { insetBlockStart: topInset, insetBlockEnd: "auto" }}>
    <div role="alert" className="plato-panel-issue__message">{message}</div>
    {(action || dismissible) && <div className="plato-panel-issue__actions">{action}{dismissible && <button type="button" onClick={() => { setDismissed(message); onDismiss?.(); }}>Dismiss</button>}</div>}
  </aside>;
}

export function PanelBody({
  flush = false,
  gap = "lg",
  className,
  bodyRef,
  children,
  ...attributes
}: {
  flush?: boolean;
  gap?: "sm" | "md" | "lg";
  className?: string;
  bodyRef?: Ref<HTMLDivElement>;
  children: ReactNode;
  "data-empty"?: boolean;
} & Pick<HTMLAttributes<HTMLDivElement>, "onScroll">) {
  return (
    <div
      {...attributes}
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
  visibility = "always",
  className,
  children,
}: {
  leading?: ReactNode;
  trailing?: ReactNode;
  bordered?: boolean;
  visibility?: ChromeVisibility;
  className?: string;
  children?: ReactNode;
}) {
  const classes = [
    "plato-panel-footer",
    bordered && "plato-panel-footer--bordered",
    className,
  ].filter(Boolean).join(" ");

  if (children !== undefined) {
    return <footer className={classes} data-visibility={visibility} hidden={visibility === "hidden"}>{children}</footer>;
  }

  return (
    <footer className={classes} data-visibility={visibility} hidden={visibility === "hidden"}>
      {leading ? <div className="plato-panel-footer__leading">{leading}</div> : <span />}
      {trailing && <div className="plato-panel-footer__trailing">{trailing}</div>}
    </footer>
  );
}
