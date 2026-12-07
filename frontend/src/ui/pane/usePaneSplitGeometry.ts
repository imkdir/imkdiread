import { useCallback, useLayoutEffect, useRef, useState } from "react";

// One active split publishes physical edge geometry for the fixed panel shells.
// A retiring workspace must not clear a replacement workspace's geometry.
const edgeOwners = new WeakMap<HTMLElement, symbol>();
const edgeNames = ["--pane-split-right", "--pane-split-top", "--pane-split-height"] as const;

export function usePaneSplitGeometry(minCompanionWidth: number) {
  const probeRef = useRef<HTMLSpanElement>(null);
  const [narrow, setNarrow] = useState(false);
  const fitsCompanion = useCallback(() =>
    (probeRef.current?.getBoundingClientRect().width ?? Infinity) >= minCompanionWidth,
  [minCompanionWidth]);

  useLayoutEffect(() => {
    const probe = probeRef.current;
    const split = probe?.parentElement;
    if (!probe || !split) return;
    const root = document.documentElement;
    const owner = Symbol();
    edgeOwners.set(root, owner);
    const update = () => {
      const rect = split.getBoundingClientRect();
      split.style.setProperty("--pane-split-width", `${rect.width}px`);
      if (edgeOwners.get(root) === owner) {
        root.style.setProperty(edgeNames[0], `${window.innerWidth - rect.right}px`);
        root.style.setProperty(edgeNames[1], `${rect.top}px`);
        root.style.setProperty(edgeNames[2], `${rect.height}px`);
      }
      setNarrow(!fitsCompanion());
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(probe);
    observer.observe(split);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      split.style.removeProperty("--pane-split-width");
      if (edgeOwners.get(root) === owner) {
        edgeOwners.delete(root);
        for (const name of edgeNames) root.style.removeProperty(name);
      }
    };
  }, [fitsCompanion]);

  return { probeRef, narrow, fitsCompanion };
}
