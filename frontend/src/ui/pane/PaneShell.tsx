import type { CSSProperties, HTMLAttributes, ReactNode, Ref, RefObject } from "react";
import "./PaneShell.css";
import { usePaneReorder, type PaneDetach } from "./usePaneReorder";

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
export function PaneSlot({ id, primary = false, docked = true, children }: { id: string; primary?: boolean; docked?: boolean; children: ReactNode }) {
  return <div data-pane-id={id} className={`plato-pane-slot${primary ? " plato-pane-slot--primary" : ""}${docked ? "" : " plato-pane-slot--detached"}`}>{children}</div>;
}

export function PaneSplit({ initialCompanionOnRight = false, storageKey, companionId, primaryId, reorderable, minCompanionWidth, probeRef, onRightPaneClick, detach, children }: {
  initialCompanionOnRight?: boolean;
  storageKey: string;
  companionId: string;
  primaryId: string;
  reorderable: boolean;
  minCompanionWidth: number;
  probeRef: RefObject<HTMLSpanElement | null>;
  onRightPaneClick?: () => void;
  detach?: PaneDetach;
  children: ReactNode;
}) {
  usePaneReorder(probeRef, storageKey, companionId, primaryId, initialCompanionOnRight, reorderable, detach);
  return <div className="plato-pane-split" data-pane-reorderable={reorderable || undefined}
    style={{ "--pane-min-companion-width": `${minCompanionWidth}px` } as CSSProperties}
    onClickCapture={onRightPaneClick ? event => {
      const root = event.currentTarget;
      const target = event.target;
      // React portals can bubble through the split without belonging to its DOM.
      if (event.defaultPrevented || event.detail === 0 || root.hasAttribute("data-pane-dragging") ||
          !(target instanceof Element) || !root.contains(target) ||
          target.closest(".plato-slide-panel, .plato-bookmark, .pdfjs-viewer__selection-pill, dialog, [role=dialog]")) return;
      const slot = target.closest("[data-pane-id]");
      if (!slot || slot.parentElement !== root) return;
      const visible = Array.from(root.children).filter(child =>
        child.matches("[data-pane-id]:not(.plato-pane-slot--detached)"));
      // PaneReorder owns the physical order through this attribute, not React
      // child order. A detached companion never participates in dismissal.
      const right = root.dataset.paneOrder === "reversed" ? visible[0] : visible.at(-1);
      if (slot !== right) return;
      const selection = root.ownerDocument.getSelection();
      if (selection && !selection.isCollapsed) return;
      // Dismiss before the target's own action, which may open a new panel.
      onRightPaneClick();
    } : undefined}>
    <span className="plato-pane-split__probe" ref={probeRef} aria-hidden="true" />
    {children}
  </div>;
}

/** A host-owned header for content with no accessible native header (e.g. iframe). */
export function PaneDragHeader({ children }: { children: ReactNode }) {
  return <div className="plato-pane-drag-header" data-pane-drag-header="">{children}</div>;
}
