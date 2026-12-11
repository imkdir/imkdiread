import { useLayoutEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { PanelButton } from "../panel";
import "./ConversationHistory.css";

export interface ConversationHistoryRow { id: number; title: string }
function HistoryTitle({ title }: { title: string }) {
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const a = outer.current, b = inner.current;
    if (!a || !b) return;
    const measure = () => {
      const overflow = Math.max(0, b.scrollWidth - a.clientWidth);
      a.dataset.overflow = String(overflow > 1);
      a.style.setProperty("--history-travel", `${-overflow}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(a); observer.observe(b); measure();
    return () => observer.disconnect();
  }, [title]);
  return <span ref={outer} className="conv-history__title"><span ref={inner}>{title}</span></span>;
}

export function ConversationHistory({ anchor, rows, activeId, loading, error, busy, armedId, onOpen, onDelete, onShare, onRetry, onClose }: {
  anchor: RefObject<HTMLSpanElement | null>; rows: readonly ConversationHistoryRow[]; activeId?: number;
  loading: boolean; error?: string; busy: boolean; armedId: number | null;
  onOpen: (id: number) => void; onDelete: (id: number) => void; onShare: (id: number) => void; onRetry: () => void; onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    let frame = 0, previous = "";
    const follow = () => {
      const source = anchor.current?.parentElement;
      const rect = source?.getBoundingClientRect();
      if (rect) {
        const width = Math.min(288, Math.max(0, window.innerWidth - 24), rect.width);
        const outside = rect.left >= width + 12;
        const left = Math.max(8, Math.min(window.innerWidth - width - 8, outside ? rect.left - width - 6 : rect.left + 4));
        const top = Math.max(8, rect.top + (outside ? 0 : 52));
        const height = Math.max(0, Math.min(rect.bottom, window.innerHeight - 8) - top);
        const pose = `${left}/${top}/${width}/${height}`;
        if (pose !== previous) { previous = pose; Object.assign(node.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, visibility: width > 0 && height > 0 ? "visible" : "hidden" }); }
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [anchor]);
  return createPortal(<aside ref={panel} className="conv-history conv-message-presentation" aria-label="Conversation history" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <header className="conv-history__header"><span>Conversations</span><PanelButton variant="icon" icon="close" aria-label="Close conversation history" onClick={onClose}/></header>
    {error && <div role="alert" className="conv-history__status">{error} <button type="button" onClick={onRetry}>Retry</button></div>}
    {loading && !rows.length && <div className="conv-history__status">Loading conversations…</div>}
    {!loading && !error && !rows.length && <div className="conv-history__status">No conversations yet.</div>}
    <div className="conv-history__rows">{rows.map(row => <div key={row.id} className="conv-history__row" data-selected={row.id === activeId}>
      <button type="button" className="conv-history__open" title={row.title} aria-current={row.id === activeId ? "true" : undefined} disabled={busy} onClick={() => onOpen(row.id)}><HistoryTitle title={row.title}/></button>
      <PanelButton variant="icon" icon={armedId === row.id ? "trash-confirm" : "trash"} aria-label={armedId === row.id ? "Confirm delete" : "Delete conversation"} title="Delete" disabled={busy} onClick={() => onDelete(row.id)}/>
      <PanelButton variant="icon" icon="share" aria-label="Share conversation" title="Share" disabled={busy} onClick={() => onShare(row.id)}/>
    </div>)}</div>
  </aside>, document.body);
}
