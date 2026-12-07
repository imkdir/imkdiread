import type { CSSProperties, HTMLAttributes, ReactNode, Ref } from "react";
import "./PaneShell.css";

export type PaneShellProps = HTMLAttributes<HTMLDivElement> & {
  ref?: Ref<HTMLDivElement>;
  /** Fill the enclosing dock, or defer all geometry to an enclosing panel. */
  layout?: "fill" | "external";
  material?: "none" | "pane";
  blurBackdrop?: boolean;
};

/** Geometry only. Feature content and its state are independent of the shell. */
export function PaneShell({ ref, layout = "fill", material = "none", blurBackdrop = false, className, children, ...attributes }: PaneShellProps) {
  return <div {...attributes} ref={ref} className={[
    "plato-pane-shell", `plato-pane-shell--${layout}`,
    material === "pane" && "plato-pane-shell--material",
    material === "pane" && blurBackdrop && "plato-pane-shell--blur",
    className,
  ].filter(Boolean).join(" ")}>{children}</div>;
}

/** An inline companion can vacate layout without unmounting its panel host. */
export function PaneSlot({ docked = true, children }: { docked?: boolean; children: ReactNode }) {
  return <div className={`plato-pane-slot${docked ? "" : " plato-pane-slot--detached"}`}>{children}</div>;
}

export function PaneSplit({ companionOnRight = false, minCompanionWidth, probeRef, children }: {
  companionOnRight?: boolean;
  minCompanionWidth: number;
  probeRef: Ref<HTMLSpanElement>;
  children: ReactNode;
}) {
  return <div className={`plato-pane-split${companionOnRight ? " plato-pane-split--reversed" : ""}`}
    style={{ "--pane-min-companion-width": `${minCompanionWidth}px` } as CSSProperties}>
    <span className="plato-pane-split__probe" ref={probeRef} aria-hidden="true" />
    {children}
  </div>;
}
