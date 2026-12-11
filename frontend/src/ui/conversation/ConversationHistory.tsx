import { useLayoutEffect, useRef } from "react";
import { PanelButton } from "../panel";
import "./ConversationHistory.css";

export interface ConversationHistoryRow { id: number; title: string; created_at: string | null }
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

// SQLite timestamps without an offset are UTC. Group by the reader's local calendar day.
function creationDate(value: string | null): Date {
  if (!value) return new Date(NaN);
  return new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value) ? value.replace(" ", "T") + "Z" : value);
}
function dayNumber(date: Date) { return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000; }
function dateGroups(rows: readonly ConversationHistoryRow[], now = new Date()) {
  const groups = new Map<string, { label: string; rows: ConversationHistoryRow[] }>();
  const yearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  for (const row of rows) {
    const date = creationDate(row.created_at);
    const valid = Number.isFinite(date.getTime());
    const day = valid ? dayNumber(date) : NaN;
    const age = dayNumber(now) - day;
    const key = valid ? String(day) : "unknown";
    const month = valid ? date.toLocaleDateString("en-US", { month: "short" }) : "";
    const weekday = valid ? date.toLocaleDateString("en-US", { weekday: "short" }) : "";
    const label = !valid ? "Unknown date" : age === 0 ? "Today" : age === 1 ? "Yesterday" : age >= 2 && age < 7
      ? date.toLocaleDateString("en-US", { weekday: "long" }) : day >= dayNumber(yearAgo)
      ? `${weekday} ${month} ${date.getDate()}` : `${month} ${date.getDate()}, ${date.getFullYear()}`;
    if (!groups.has(key)) groups.set(key, { label, rows: [] });
    groups.get(key)!.rows.push(row);
  }
  return [...groups.entries()];
}

export function ConversationHistory({ rows, activeId, loading, error, busy, armedId, topInset, onOpen, onDelete, onShare, onRetry, onClose, onPreferences }: {
  rows: readonly ConversationHistoryRow[]; activeId?: number;
  loading: boolean; error?: string; busy: boolean; armedId: number | null; topInset: number;
  onOpen: (id: number) => void; onDelete: (id: number) => void; onShare: (id: number) => void; onRetry: () => void; onClose: () => void; onPreferences?: () => void;
}) {
  return <aside className="conv-history" style={{ top: topInset }} aria-label="Conversation history" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <div className="conv-history__rows">
      {error && <div role="alert" className="conv-history__status">{error} <button type="button" onClick={onRetry}>Retry</button></div>}
      {loading && !rows.length && <div className="conv-history__status">Loading conversations…</div>}
      {!loading && !error && !rows.length && <div className="conv-history__status">No conversations yet.</div>}
      {dateGroups(rows).map(([key, group]) => <section key={key} className="conv-history__group" aria-label={group.label}>
        <h3 className="conv-history__date">{group.label}</h3>
        {group.rows.map(row => <div key={row.id} className="conv-history__row" data-selected={row.id === activeId} data-armed={armedId === row.id}>
          <button type="button" className="conv-history__open" title={row.title} aria-current={row.id === activeId ? "true" : undefined} disabled={busy} onClick={event => { onOpen(row.id); const surface = event.currentTarget.closest(".conv-surface"); if (surface && surface.clientWidth < 640) onClose(); }}><HistoryTitle title={row.title}/></button>
          <div className="conv-history__actions">
            <PanelButton variant="icon" icon={armedId === row.id ? "trash-confirm" : "trash"} aria-label={armedId === row.id ? "Confirm delete" : "Delete conversation"} title="Delete" disabled={busy} onClick={() => onDelete(row.id)}/>
            <PanelButton variant="icon" icon="share" aria-label="Share conversation" title="Share" disabled={busy} onClick={() => onShare(row.id)}/>
          </div>
        </div>)}
      </section>)}
    </div>
    {onPreferences && <footer className="conv-history__footer"><PanelButton variant="icon" icon="settings" aria-label="Conversation preferences" title="Conversation preferences" onClick={onPreferences}/></footer>}
  </aside>;
}
