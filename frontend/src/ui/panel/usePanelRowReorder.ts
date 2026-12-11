import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

type Drag = { id: string; pointer: number; offset: number; y: number; initial: string[] };

/** Stable keyed rows reflow in place; persistence happens only on drop. */
export function usePanelRowReorder(ids: string[], onCommit: (ids: string[]) => void, disabled = false) {
  const container = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const orderRef = useRef(ids);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const before = useRef<Map<string, number> | null>(null);
  const animations = useRef(new Map<HTMLElement, Animation>());
  const frame = useRef(0);
  const keyboardFocus = useRef<string | null>(null);
  const order = draft ?? ids;
  useLayoutEffect(() => { if (!drag.current) orderRef.current = order; }, [order]);

  function rows() {
    return Array.from(container.current?.querySelectorAll<HTMLElement>("[data-reorder-id]") ?? []);
  }
  function rememberPositions(except?: string) {
    before.current = new Map(rows().filter(row => row.dataset.reorderId !== except)
      .map(row => [row.dataset.reorderId!, row.getBoundingClientRect().top]));
  }
  function moveVisualRow() {
    const active = drag.current;
    if (!active) return;
    const row = rows().find(node => node.dataset.reorderId === active.id);
    if (!row || !row.offsetParent) return;
    const top = row.offsetParent.getBoundingClientRect().top + row.offsetTop;
    row.style.transform = `translateY(${active.y - active.offset - top}px)`;
  }
  function reorderAtPointer() {
    const active = drag.current;
    if (!active) return;
    const nodes = rows();
    const row = nodes.find(node => node.dataset.reorderId === active.id);
    if (!row || !row.offsetParent) return;
    const center = active.y - active.offset + row.offsetHeight / 2;
    // Compare layout positions, not animated rectangles, to avoid oscillating
    // while the neighbouring rows are still moving into their new slots.
    const groupTop = row.offsetParent.getBoundingClientRect().top;
    const slot = nodes.filter(node => node !== row && center > groupTop + node.offsetTop + node.offsetHeight / 2).length;
    const next = orderRef.current.filter(id => id !== active.id);
    next.splice(slot, 0, active.id);
    if (next.join("\u0000") !== orderRef.current.join("\u0000")) {
      rememberPositions(active.id);
      orderRef.current = next;
      setDraft(next);
    }
    moveVisualRow();
  }
  function scrollDuringDrag() {
    const active = drag.current;
    if (!active) return;
    const scroller = container.current?.closest<HTMLElement>(".plato-panel-body");
    if (scroller) {
      const bounds = scroller.getBoundingClientRect();
      const edge = 56;
      const delta = active.y < bounds.top + edge ? -Math.min(14, (bounds.top + edge - active.y) / 4) :
        active.y > bounds.bottom - edge ? Math.min(14, (active.y - bounds.bottom + edge) / 4) : 0;
      if (delta) {
        const previous = scroller.scrollTop;
        scroller.scrollTop += delta;
        if (scroller.scrollTop !== previous) reorderAtPointer();
      }
    }
    frame.current = requestAnimationFrame(scrollDuringDrag);
  }
  function finish(commit: boolean) {
    const active = drag.current;
    if (!active) return;
    const next = orderRef.current;
    rememberPositions();
    drag.current = null;
    cancelAnimationFrame(frame.current);
    for (const row of rows()) row.style.removeProperty("transform");
    setDragged(null);
    setDraft(null);
    if (container.current?.hasPointerCapture(active.pointer)) container.current.releasePointerCapture(active.pointer);
    if (commit && next.join("\u0000") !== active.initial.join("\u0000")) {
      onCommit(next);
      setAnnouncement(`Moved to position ${next.indexOf(active.id) + 1} of ${next.length}`);
    }
  }

  useLayoutEffect(() => {
    const positions = before.current;
    before.current = null;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (positions) for (const row of rows()) {
      if (row.dataset.reorderId === drag.current?.id) continue;
      const previous = positions.get(row.dataset.reorderId!);
      if (previous === undefined) continue;
      animations.current.get(row)?.cancel();
      animations.current.delete(row);
      const delta = previous - row.getBoundingClientRect().top;
      if (!reduced && Math.abs(delta) > 0.5 && typeof row.animate === "function") {
        const animation = row.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }],
          { duration: 180, easing: "cubic-bezier(.22,1,.36,1)" });
        animations.current.set(row, animation);
        const retire = () => { if (animations.current.get(row) === animation) animations.current.delete(row); };
        animation.onfinish = retire;
        animation.oncancel = retire;
      }
    }
    moveVisualRow();
    if (keyboardFocus.current) {
      rows().find(row => row.dataset.reorderId === keyboardFocus.current)?.querySelector<HTMLElement>("[data-reorder-grip]")?.focus({ preventScroll: true });
      keyboardFocus.current = null;
    }
  });
  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    drag.current = null;
    for (const animation of animations.current.values()) animation.cancel();
    animations.current.clear();
  }, []);

  function gripProps(id: string) {
    return {
      "data-reorder-grip": true,
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (disabled || drag.current || !event.isPrimary || event.button !== 0 || !container.current) return;
        const row = event.currentTarget.closest<HTMLElement>("[data-reorder-id]");
        if (!row) return;
        const offset = event.clientY - row.getBoundingClientRect().top;
        animations.current.get(row)?.cancel();
        animations.current.delete(row);
        drag.current = { id, pointer: event.pointerId, offset, y: event.clientY, initial: [...ids] };
        orderRef.current = [...ids];
        container.current.setPointerCapture(event.pointerId);
        setDraft([...ids]);
        setDragged(id);
        event.preventDefault();
        frame.current = requestAnimationFrame(scrollDuringDrag);
      },
      onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        if (disabled || drag.current || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const from = ids.indexOf(id);
        const to = from + (event.key === "ArrowUp" ? -1 : 1);
        if (from < 0 || to < 0 || to >= ids.length) return;
        rememberPositions();
        const next = [...ids];
        next.splice(from, 1); next.splice(to, 0, id);
        keyboardFocus.current = id;
        onCommit(next);
        setAnnouncement(`Moved to position ${to + 1} of ${ids.length}`);
      },
    };
  }

  return { order, dragged, announcement, gripProps, containerProps: {
    ref: container,
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      if (drag.current?.pointer !== event.pointerId) return;
      drag.current.y = event.clientY;
      reorderAtPointer();
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      if (drag.current?.pointer === event.pointerId) finish(true);
    },
    onPointerCancel(event: PointerEvent<HTMLDivElement>) {
      if (drag.current?.pointer === event.pointerId) finish(false);
    },
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      if (drag.current?.pointer === event.pointerId) finish(false);
    },
  } };
}
