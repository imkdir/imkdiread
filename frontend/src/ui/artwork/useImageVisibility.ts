import { useEffect, useState, type RefObject } from "react";
import { admitAfterPanelMotion } from "../panel";

const pending = new Map<Element, (intersecting: boolean) => void>();
let observer: IntersectionObserver | undefined;

export function useImageVisibility(ref: RefObject<Element | null>, lazy = true, waitForPanelMotion = false) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const target = ref.current;
    if (!lazy || visible || !target || typeof IntersectionObserver === "undefined") return;
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) pending.get(entry.target)?.(entry.isIntersecting);
    }, { rootMargin: "120px" });
    let cancelAdmission: (() => void) | undefined;
    const cleanup = () => {
      cancelAdmission?.();
      cancelAdmission = undefined;
      pending.delete(target);
      observer?.unobserve(target);
    };
    const admit = () => { cleanup(); setVisible(true); };
    pending.set(target, intersecting => {
      if (!intersecting) { cancelAdmission?.(); cancelAdmission = undefined; return; }
      if (!waitForPanelMotion) admit();
      else cancelAdmission ??= admitAfterPanelMotion(target, admit);
    });
    observer.observe(target);
    return cleanup;
  }, [lazy, ref, visible, waitForPanelMotion]);
  return !lazy || visible || typeof IntersectionObserver === "undefined";
}
