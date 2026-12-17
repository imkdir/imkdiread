import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

type DrawerInsets = { left: number; top: number; right: number; bottom: number };

type DrawerGeometryOptions = {
  anchorRect?: DOMRect | null;
  defaultPlacement: "anchor" | "center";
  defaultTop?: number;
  defaultSize: { width: number; height: number };
  defaultViewportRatio?: { width: number; height: number };
  minSize: { width: number; height: number };
  viewportInsets?: DrawerInsets;
  active?: boolean;
};

interface DrawerRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const VIEWPORT_PADDING = 16;
const ANCHOR_GAP = 12;
const TOP_OFFSET = 72;
const DEFAULT_INSETS: DrawerInsets = { left: VIEWPORT_PADDING, top: TOP_OFFSET, right: VIEWPORT_PADDING, bottom: VIEWPORT_PADDING };

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function getViewportBounds(insets: DrawerInsets) {
  return {
    left: insets.left,
    top: insets.top,
    maxWidth: Math.max(0, window.innerWidth - insets.left - insets.right),
    maxHeight: Math.max(0, window.innerHeight - insets.top - insets.bottom),
  };
}

function clampRect(
  rect: DrawerRect,
  minSize: { width: number; height: number },
  insets: DrawerInsets,
): DrawerRect {
  const bounds = getViewportBounds(insets);
  const width = clamp(rect.width, minSize.width, bounds.maxWidth);
  const height = clamp(rect.height, minSize.height, bounds.maxHeight);

  return {
    width,
    height,
    left: clamp(
      rect.left,
      bounds.left,
      bounds.left + bounds.maxWidth - width,
    ),
    top: clamp(rect.top, bounds.top, bounds.top + bounds.maxHeight - height),
  };
}

function getDefaultRect(
  anchorRect: DOMRect | null | undefined,
  defaultSize: { width: number; height: number },
  minSize: { width: number; height: number },
  placement: "anchor" | "center",
  insets: DrawerInsets,
  defaultTop?: number,
): DrawerRect {
  const bounds = getViewportBounds(insets);
  const width = clamp(defaultSize.width, minSize.width, bounds.maxWidth);
  const height = clamp(defaultSize.height, minSize.height, bounds.maxHeight);

  const preferredLeft =
    placement === "center"
      ? bounds.left + (bounds.maxWidth - width) / 2
      : anchorRect
        ? anchorRect.right - width
        : bounds.left + bounds.maxWidth - width;
  const preferredTop =
    placement === "center"
      ? bounds.top + (bounds.maxHeight - height) / 2
      : anchorRect
        ? anchorRect.bottom + ANCHOR_GAP
        : bounds.top + ANCHOR_GAP;

  return clampRect(
    {
      left: preferredLeft,
      top: defaultTop ?? preferredTop,
      width,
      height,
    },
    minSize,
    insets,
  );
}

export function useFloatingDrawerGeometry({
  anchorRect, defaultPlacement, defaultTop, defaultSize, defaultViewportRatio, minSize,
  viewportInsets = DEFAULT_INSETS, active = true,
}: DrawerGeometryOptions) {
  const { left, top, right, bottom } = viewportInsets;
  const insets = useMemo(() => ({ left, top, right, bottom }), [left, top, right, bottom]);
  const defaultRect = useMemo(
    () =>
      getDefaultRect(
        anchorRect,
        defaultViewportRatio
          ? {
              width: window.innerWidth * defaultViewportRatio.width,
              height: window.innerHeight * defaultViewportRatio.height,
            }
          : defaultSize,
        minSize,
        defaultPlacement,
        insets,
        defaultTop,
      ),
    [anchorRect, defaultPlacement, defaultTop, defaultSize, defaultViewportRatio, minSize, insets],
  );
  const resolvedMinSize = useMemo(
    () => ({
      width: minSize.width,
      height: minSize.height,
    }),
    [minSize.height, minSize.width],
  );
  const [rect, setRect] = useState<DrawerRect>(defaultRect);
  const activeInteractionCleanupRef = useRef<(() => void) | null>(null);

  const stopActiveInteraction = useCallback(() => {
    activeInteractionCleanupRef.current?.();
    activeInteractionCleanupRef.current = null;
  }, []);

  useEffect(() => {
    if (!active) return;
    const handleResize = () => {
      setRect(current => {
        const next = clampRect(current, resolvedMinSize, insets);
        return next.left === current.left && next.top === current.top && next.width === current.width && next.height === current.height ? current : next;
      });
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [active, resolvedMinSize, insets]);

  useEffect(() => {
    if (!active) stopActiveInteraction();
    return () => stopActiveInteraction();
  }, [active, stopActiveInteraction, insets]);

  const bindPointerInteraction = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      onMove: (moveEvent: PointerEvent) => void,
    ) => {
      if (!active || event.button !== 0 || !event.isPrimary) {
        return;
      }

      event.preventDefault();
      stopActiveInteraction();

      const captureTarget = event.currentTarget;
      const pointerId = event.pointerId;

      const handlePointerMove = (moveEvent: PointerEvent) => {
        if (!moveEvent.isPrimary || moveEvent.pointerId !== pointerId) {
          return;
        }

        onMove(moveEvent);
      };

      const finish = () => {
        captureTarget.removeEventListener("pointermove", handlePointerMove);
        captureTarget.removeEventListener("pointerup", finish);
        captureTarget.removeEventListener("pointercancel", finish);
        captureTarget.removeEventListener("lostpointercapture", finish);
        window.removeEventListener("blur", finish);

        if (captureTarget.hasPointerCapture(pointerId)) {
          captureTarget.releasePointerCapture(pointerId);
        }

        if (activeInteractionCleanupRef.current === finish) {
          activeInteractionCleanupRef.current = null;
        }
      };

      captureTarget.setPointerCapture(pointerId);
      captureTarget.addEventListener("pointermove", handlePointerMove);
      captureTarget.addEventListener("pointerup", finish);
      captureTarget.addEventListener("pointercancel", finish);
      captureTarget.addEventListener("lostpointercapture", finish);
      window.addEventListener("blur", finish);

      activeInteractionCleanupRef.current = finish;
    },
    [active, stopActiveInteraction],
  );

  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (
      event.target instanceof Element &&
      event.target.closest("button, input, textarea, select, a, [role=button], [contenteditable]:not([contenteditable=false])")
    ) {
      return;
    }

    const startX = event.clientX;
    const startY = event.clientY;
    const startRect = rect;

    bindPointerInteraction(event, (moveEvent) => {
      setRect(
        clampRect(
          {
            ...startRect,
            left: startRect.left + (moveEvent.clientX - startX),
            top: startRect.top + (moveEvent.clientY - startY),
          },
          resolvedMinSize,
          insets,
        ),
      );
    });
  };

  const startResize = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();

    const startX = event.clientX;
    const startY = event.clientY;
    const startRect = rect;

    bindPointerInteraction(event, (moveEvent) => {
      setRect(
        clampRect(
          {
            ...startRect,
            width: startRect.width + (moveEvent.clientX - startX),
            height: startRect.height + (moveEvent.clientY - startY),
          },
          resolvedMinSize,
          insets,
        ),
      );
    });
  };

  return { rect, startDrag, startResize };
}
