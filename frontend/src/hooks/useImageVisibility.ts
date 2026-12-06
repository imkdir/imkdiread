import { useEffect, useState, type RefObject } from "react";

const pending = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;

export function useImageVisibility(ref: RefObject<Element | null>, lazy = true) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const target = ref.current;
    if (!lazy || visible || !target || typeof IntersectionObserver === "undefined") return;
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) pending.get(entry.target)?.();
      }
    }, { rootMargin: "120px" });
    const cleanup = () => {
      pending.delete(target);
      observer?.unobserve(target);
    };
    pending.set(target, () => {
      cleanup();
      setVisible(true);
    });
    observer.observe(target);
    return cleanup;
  }, [lazy, ref, visible]);
  return !lazy || visible || typeof IntersectionObserver === "undefined";
}
