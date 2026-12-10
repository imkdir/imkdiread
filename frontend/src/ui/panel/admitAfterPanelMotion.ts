type PanelAdmission = {
  jobs: Set<() => void>;
  schedule: () => void;
  dispose: () => void;
};
const panelAdmissions = new WeakMap<HTMLElement, PanelAdmission>();

/** New gallery images wait for the actual slide to finish. Moving tiles can
 * intersect the observer's prefetch margin before the panel is even visible.
 * One gate per panel, no per-frame polling and no revocation of loaded images. */
export function admitAfterPanelMotion(target: Element, admit: () => void): () => void {
  const host = target.closest<HTMLElement>(".plato-slide-panel");
  const content = host?.querySelector<HTMLElement>(":scope > .plato-slide-panel__track > .plato-slide-panel__content");
  if (!host || !content) { admit(); return () => {}; }
  let gate = panelAdmissions.get(host);
  if (!gate) {
    const jobs = new Set<() => void>();
    let frame = 0;
    const schedule = () => { if (!frame) frame = requestAnimationFrame(flush); };
    const observer = new MutationObserver(schedule);
    const onMotion = (event: Event) => { if (event.target === content) schedule(); };
    const dispose = () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      content.removeEventListener("transitionend", onMotion);
      content.removeEventListener("transitioncancel", onMotion);
      panelAdmissions.delete(host);
    };
    const flush = () => {
      frame = 0;
      if (host.classList.contains("is-closed") || host.dataset.bookmarkSwitch === "outgoing" || host.hasAttribute("data-bookmark-width-flight")) return;
      if (content.getAnimations?.().some(animation => animation.pending || animation.playState === "running")) return;
      const ready = [...jobs];
      jobs.clear();
      dispose();
      ready.forEach(job => job());
    };
    observer.observe(host, { attributes: true, attributeFilter: ["class", "data-bookmark-switch", "data-bookmark-width-flight"] });
    content.addEventListener("transitionend", onMotion);
    content.addEventListener("transitioncancel", onMotion);
    gate = { jobs, schedule, dispose };
    panelAdmissions.set(host, gate);
  }
  const owner = gate;
  owner.jobs.add(admit);
  owner.schedule();
  return () => {
    owner.jobs.delete(admit);
    if (!owner.jobs.size && panelAdmissions.get(host) === owner) owner.dispose();
  };
}
