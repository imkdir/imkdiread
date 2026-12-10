import type React from "react";
import { motion, type MotionProps } from "framer-motion";
import { PanelHeader } from "./PanelChrome";
import { PanelNavButton } from "./PanelControls";
import { useFloatingDrawerGeometry } from "./useFloatingDrawerGeometry";
import "./FloatingDrawer.css";

interface FloatingDrawerProps {
  isOpen: boolean;
  title: string;
  onClose: () => void;
  className?: string;
  anchorRect?: DOMRect | null;
  defaultPlacement?: "anchor" | "center";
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
  children: React.ReactNode;
  bodyStyle?: React.CSSProperties;
  motionProps?: MotionProps;
}

export const FloatingDrawer: React.FC<FloatingDrawerProps> = ({
  isOpen,
  ...props
}) => {
  if (!isOpen) {
    return null;
  }

  return <FloatingDrawerPanel {...props} />;
};

export function DrawerContent({
  title,
  onClose,
  onHeaderPointerDown,
  bodyStyle,
  children,
}: Pick<FloatingDrawerProps, "title" | "onClose" | "bodyStyle" | "children"> & {
  onHeaderPointerDown?: React.PointerEventHandler<HTMLElement>;
}) {
  return (
    <>
      <PanelHeader title={title} className="floating-drawer__header" onPointerDown={onHeaderPointerDown}
        trailing={<PanelNavButton direction="close" aria-label="Close" title="Close"
          onPointerDown={(event) => event.stopPropagation()} onClick={onClose} />} />
      <div className="floating-drawer__body" style={bodyStyle}>
        {children}
      </div>
    </>
  );
}

const FloatingDrawerPanel: React.FC<Omit<FloatingDrawerProps, "isOpen">> = ({
  title,
  onClose,
  className,
  anchorRect,
  defaultPlacement = "anchor",
  defaultSize = { width: 420, height: 560 },
  defaultViewportRatio,
  minSize = { width: 320, height: 260 },
  children,
  bodyStyle,
  motionProps,
}) => {
  const { rect, startDrag, startResize } = useFloatingDrawerGeometry({
    anchorRect, defaultPlacement, defaultSize, defaultViewportRatio, minSize,
  });

  return (
    <motion.div
      className={className ? "floating-drawer " + className : "floating-drawer"}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }}
      {...motionProps}
    >
      <DrawerContent title={title} onClose={onClose} onHeaderPointerDown={startDrag} bodyStyle={bodyStyle}>
        {children}
      </DrawerContent>

      <div className="floating-drawer__resize-handle" onPointerDown={startResize} />
    </motion.div>
  );
};
