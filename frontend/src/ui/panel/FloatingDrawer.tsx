import type React from "react";
import { motion, type MotionProps } from "framer-motion";
import { PanelHeader } from "./PanelChrome";
import { PanelNavButton } from "./PanelControls";
import { useFloatingDrawerGeometry } from "./useFloatingDrawerGeometry";
import "./FloatingDrawer.css";

interface FloatingDrawerProps {
  isOpen: boolean;
  chrome?: "default" | "none";
  keepMounted?: boolean;
  title?: string;
  onClose?: () => void;
  className?: string;
  "aria-label"?: string;
  anchorRect?: DOMRect | null;
  defaultPlacement?: "anchor" | "center";
  defaultTop?: number;
  defaultSize?: {
    width: number;
    height: number;
  };
  defaultViewportRatio?: {
    width: number;
    height: number;
  };
  minSize?: {
    width: number;
    height: number;
  };
  viewportInsets?: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  children: React.ReactNode | ((controls: { startDrag: React.PointerEventHandler<HTMLElement> }) => React.ReactNode);
  bodyStyle?: React.CSSProperties;
  style?: React.CSSProperties;
  motionProps?: MotionProps;
}

export const FloatingDrawer: React.FC<FloatingDrawerProps> = ({
  isOpen,
  keepMounted = false,
  ...props
}) => {
  if (!isOpen && !keepMounted) {
    return null;
  }

  return <FloatingDrawerPanel isOpen={isOpen} {...props} />;
};

export function DrawerContent({
  title = "",
  onClose,
  onHeaderPointerDown,
  bodyStyle,
  children,
}: Pick<FloatingDrawerProps, "title" | "onClose" | "bodyStyle"> & {
  onHeaderPointerDown?: React.PointerEventHandler<HTMLElement>;
  children: React.ReactNode;
}) {
  return (
    <>
      <PanelHeader title={title} className="floating-drawer__header" onPointerDown={onHeaderPointerDown}
        trailing={onClose ? <PanelNavButton direction="close" aria-label="Close" title="Close"
          onPointerDown={(event) => event.stopPropagation()} onClick={onClose} /> : undefined} />
      <div className="floating-drawer__body" style={bodyStyle}>
        {children}
      </div>
    </>
  );
}

const FloatingDrawerPanel: React.FC<Omit<FloatingDrawerProps, "keepMounted">> = ({
  isOpen,
  chrome = "default",
  title,
  onClose,
  className,
  "aria-label": ariaLabel,
  anchorRect,
  defaultPlacement = "anchor",
  defaultTop,
  defaultSize = { width: 420, height: 560 },
  defaultViewportRatio,
  minSize = { width: 320, height: 260 },
  viewportInsets,
  children,
  bodyStyle,
  style,
  motionProps,
}) => {
  const { rect, startDrag, startResize } = useFloatingDrawerGeometry({
    anchorRect, defaultPlacement, defaultTop, defaultSize, defaultViewportRatio, minSize, viewportInsets, active: isOpen,
  });

  const content = typeof children === "function" ? children({ startDrag }) : children;
  const resolvedStyle: React.CSSProperties = {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    ...style,
  };

  if (chrome === "none") {
    return (
      <div
        hidden={!isOpen}
        className={className}
        style={resolvedStyle}
        aria-label={ariaLabel}
      >
        {content}
        <div className="floating-drawer__resize-handle" onPointerDown={startResize} />
      </div>
    );
  }

  return (
    <motion.div
      hidden={!isOpen}
      className={className ? "floating-drawer " + className : "floating-drawer"}
      style={resolvedStyle}
      aria-label={ariaLabel}
      {...motionProps}
    >
      <DrawerContent title={title} onClose={onClose} onHeaderPointerDown={startDrag} bodyStyle={bodyStyle}>
        {content}
      </DrawerContent>

      <div className="floating-drawer__resize-handle" onPointerDown={startResize} />
    </motion.div>
  );
};
