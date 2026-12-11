import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../icon";
import { resolveQuoteCitation, type QuoteCitationGroup, type QuoteCitationTarget, type QuoteCitationReference } from "./quoteCitations";

import type { PageAttachment } from "../../domain/pageAttachments";

// eslint-disable-next-line react-refresh/only-export-components
export const ConversationCitationContext = createContext<{ groups: readonly QuoteCitationGroup[]; open: (target: QuoteCitationTarget, trigger: HTMLElement) => void; resolvePage?: (excerpt: string) => Promise<PageAttachment | undefined>; openPage?: (ref: PageAttachment, excerpt: string) => void; select?: () => void } | null>(null);

export function ConversationCitation({ excerpt, reference }: { excerpt: string; reference?: QuoteCitationReference }) {
  const context = useContext(ConversationCitationContext);
  const target = useMemo(() => context ? resolveQuoteCitation(excerpt, context.groups, reference) : null, [context, excerpt, reference]);
  const trigger = useRef<HTMLSpanElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const [pageTarget, setPageTarget] = useState<PageAttachment>();
  const [resolvedFor, setResolvedFor] = useState({ context, target, excerpt, reference });
  if (resolvedFor.context !== context || resolvedFor.target !== target ||
      resolvedFor.excerpt !== excerpt || resolvedFor.reference !== reference) {
    setResolvedFor({ context, target, excerpt, reference });
    setPageTarget(undefined);
  }
  useEffect(() => {
    if (target || !context?.resolvePage) return;
    let cancelled = false;
    const resolve = () => { void context.resolvePage?.(excerpt).then(ref => { if (!cancelled) setPageTarget(ref); }); };
    const node = trigger.current;
    const observer = node && typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { observer?.disconnect(); resolve(); }
    }, { rootMargin: "100px" }) : undefined;
    if (observer && node) observer.observe(node); else resolve();
    return () => { cancelled = true; observer?.disconnect(); };
  }, [context, target, excerpt, reference]);
  const active = Boolean(position && target);
  useEffect(() => {
    if (!active) return;
    const close = () => setPosition(null);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !action.current?.contains(event.target)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); close(); trigger.current?.focus({ preventScroll: true }); }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    action.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [active]);
  const content = <>“<em>{excerpt}</em>”</>;
  if (!target || !context) return <span ref={trigger} className={pageTarget ? "conv-md__citation" : "conv-md__quotation"}
    role={pageTarget ? "button" : undefined} tabIndex={pageTarget ? 0 : undefined}
    onClick={pageTarget ? event => { if (!window.getSelection()?.toString().trim()) { event.stopPropagation(); context?.openPage?.(pageTarget, excerpt); } } : undefined}
    onKeyDown={pageTarget ? event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); context?.openPage?.(pageTarget, excerpt); } } : undefined}>{content}</span>;
  const toggle = (element: HTMLElement, point?: { x: number; y: number } | null) => {
    if (position) { setPosition(null); return; }
    context.select?.();
    const rect = element.getBoundingClientRect();
    const x = point?.x ?? (rect.left + rect.right) / 2;
    const y = point?.y ?? rect.top;
    const below = y < 54;
    const top = below ? (point?.y ?? rect.bottom) + 5 : y - 5;
    setPosition({ left: Math.max(24, Math.min(window.innerWidth - 24, x)), top: Math.max(5, Math.min(window.innerHeight - (below ? 45 : 5), top)), below });
  };
  return <>
    <span ref={trigger} role="button" tabIndex={0} className="conv-md__citation" aria-haspopup="dialog" aria-expanded={active}
      onPointerDown={event => {
        pressedAt.current = event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
      }} onPointerCancel={() => { pressedAt.current = null; }}
      onClick={event => {
        const point = event.detail > 0 ? pressedAt.current ?? { x: event.clientX, y: event.clientY } : null;
        pressedAt.current = null;
        if (window.getSelection()?.toString().trim()) return;
        event.stopPropagation();
        toggle(event.currentTarget, point);
      }} onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); toggle(event.currentTarget); }
      }}>{content}</span>
    {active && position && createPortal(<div role="dialog" aria-label="Quote actions" className={`pdfjs-viewer__selection-pill conv-citation-popover${position.below ? " pdfjs-viewer__selection-pill--below" : ""}`} style={{ left: position.left, top: position.top }}>
      <button ref={action} type="button" className="pdfjs-viewer__pill-btn" data-action="save" aria-label="Quote" title="Quote" onClick={event => {
        event.stopPropagation();
        setPosition(null);
        if (trigger.current) context.open(target, trigger.current);
      }}><AppIcon name="quotation" size={16} /></button>
    </div>, document.body)}
  </>;
}
