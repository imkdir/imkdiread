import { useEffectEvent, useId, useLayoutEffect, useRef, useState, type MouseEventHandler, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PanelButton } from "./PanelControls";
import "./PanelConfirmation.css";

type Decision = {
  title: string;
  message: string;
  acceptLabel: string;
  tone?: "accent" | "danger";
  onAccept: () => void;
  onCancel: () => void;
};

// A nonmodal decision anchored to the initiating action. It does not claim
// space in the list, form, or transcript beneath it.
export function PanelConfirmation({ anchor, title, message, acceptLabel, tone = "danger", onAccept, onCancel }: Decision & { anchor: HTMLButtonElement }) {
  const card = useRef<HTMLDivElement>(null);
  const id = useId();
  const dismiss = useEffectEvent(onCancel);

  useLayoutEffect(() => {
    function position() {
      const node = card.current;
      const rect = anchor.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      if (!node) return;
      if (!anchor.isConnected || rect.bottom <= 0 || rect.top >= height || rect.width === 0) { dismiss(); return; }
      const gap = 6;
      const edge = 8;
      const left = Math.max(edge, Math.min(rect.right - node.offsetWidth, width - node.offsetWidth - edge));
      const below = rect.bottom + gap;
      const above = rect.top - node.offsetHeight - gap;
      const top = below + node.offsetHeight <= height - edge || above < edge ? below : above;
      node.style.left = left + "px";
      node.style.top = Math.max(edge, Math.min(top, height - node.offsetHeight - edge)) + "px";
    }

    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !card.current?.contains(event.target) && !anchor.contains(event.target)) dismiss();
    }

    position();
    card.current?.querySelector("button")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [anchor]);

  function choose(action: () => void) {
    action();
    requestAnimationFrame(() => { if (anchor.isConnected && !anchor.disabled && document.activeElement === document.body) anchor.focus({ preventScroll: true }); });
  }

  return createPortal(<div ref={card} className="plato-panel-confirmation" role="dialog"
    aria-labelledby={id + "-title"} aria-describedby={id + "-message"} data-panel-capture-exclude
    onPointerDown={event => event.stopPropagation()}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && !anchor.contains(event.relatedTarget)) onCancel();
    }}
    onKeyDown={event => {
      if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      choose(onCancel);
    }}>
    <div className="plato-panel-confirmation__title" id={id + "-title"}>{title}</div>
    <p id={id + "-message"}>{message}</p>
    <div className="plato-panel-confirmation__buttons">
      <PanelButton size="sm" onClick={() => choose(onCancel)}>Cancel</PanelButton>
      <PanelButton variant="bordered" size="sm" tone={tone} onClick={() => choose(onAccept)}>{acceptLabel}</PanelButton>
    </div>
  </div>, document.body);
}

export function ConfirmAction({ trigger, onAccept, ...decision }: Omit<Decision, "onCancel"> & {
  trigger: (props: { onClick: MouseEventHandler<HTMLButtonElement>; "aria-expanded": boolean; "aria-haspopup": "dialog" }) => ReactNode;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const close = () => setAnchor(undefined);
  return <>
    {trigger({ onClick: event => { event.stopPropagation(); setAnchor(anchor ? undefined : event.currentTarget); },
      "aria-expanded": Boolean(anchor), "aria-haspopup": "dialog" })}
    {anchor && <PanelConfirmation {...decision} anchor={anchor} onCancel={close} onAccept={() => { close(); onAccept(); }} />}
  </>;
}
