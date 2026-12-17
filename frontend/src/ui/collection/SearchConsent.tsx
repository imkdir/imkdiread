import { useEffectEvent, useId, useLayoutEffect, useRef, type RefObject } from "react";
import { PanelButton } from "../panel";
import "./SearchConsent.css";

type Props = {
  anchor: RefObject<HTMLInputElement | null>;
  disclosure: string;
  onApprove: () => void;
  onDismiss: () => void;
};

// Occupy the search results body. The enclosing panel owns expansion,
// scrolling and appearance; this is neither a dialog nor a second surface.
export function SearchConsent({ anchor, disclosure, onApprove, onDismiss }: Props) {
  const id = useId();
  const body = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  function finish(action: () => void) {
    action();
    anchor.current?.focus({ preventScroll: true });
  }
  const escape = useEffectEvent(() => finish(onDismiss));

  useLayoutEffect(() => {
    const region = body.current;
    const field = anchor.current;
    if (!region || !field) return;
    heading.current?.focus({ preventScroll: true });
    function keydown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      const target = event.target;
      if (!(target instanceof Node) || (target !== field && !region?.contains(target))) return;
      event.preventDefault();
      event.stopPropagation();
      escape();
    }
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  }, [anchor]);

  return <section ref={body} className="search-consent" aria-labelledby={id}>
    <h3 id={id} ref={heading} tabIndex={-1} aria-describedby={`${id}-disclosure`}>Search with Gemini?</h3>
    <p id={`${id}-disclosure`}>{disclosure} Plato remembers this choice in this browser. Change it in Profile → Privacy.</p>
    <div className="search-consent__actions">
      <PanelButton variant="text" onClick={() => finish(onDismiss)}>Cancel</PanelButton>
      <PanelButton variant="bordered" tone="accent" onClick={() => finish(onApprove)}>Search with Gemini</PanelButton>
    </div>
  </section>;
}
