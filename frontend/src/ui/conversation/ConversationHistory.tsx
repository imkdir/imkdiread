import { useLayoutEffect, useRef, type ReactNode } from "react";
import { PanelButton } from "../panel";
import "./ConversationHistory.css";
import type { ConversationHistoryRow } from "../../domain/conversationPresentation";

function HistoryTitle({ title }: { title: string }) {
  return <span className="conv-history__title"><span>{title}</span></span>;
}

function useHistoryTitleMetrics(rows: readonly { id: number; title: string }[]) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const titles = Array.from(root.querySelectorAll<HTMLElement>(".conv-history__title"));
    const measure = (outer: HTMLElement) => {
      const inner = outer.firstElementChild as HTMLElement | null;
      if (!inner) return;
      const overflow = Math.max(0, inner.scrollWidth - outer.clientWidth);
      outer.dataset.overflow = String(overflow > 1);
      outer.style.setProperty("--history-travel", `${-overflow}px`);
    };
    const observer = new ResizeObserver(entries => {
      const changed = new Set<HTMLElement>();
      for (const { target } of entries) {
        const title = target.closest<HTMLElement>(".conv-history__title");
        if (title) changed.add(title);
      }
      changed.forEach(measure);
    });
    for (const title of titles) {
      observer.observe(title);
      if (title.firstElementChild) observer.observe(title.firstElementChild);
      measure(title);
    }
    return () => observer.disconnect();
  }, [rows]);
  return ref;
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

function HistoryRow({ title, workTitle, selected, armed = false, busy = false, onOpen, actions }: {
  title: string; workTitle?: string; selected: boolean; armed?: boolean; busy?: boolean;
  onOpen: (trigger: HTMLButtonElement) => void; actions?: ReactNode;
}) {
  return <div className="conv-history__row" data-selected={selected} data-armed={armed}>
    <button type="button" className="conv-history__open" data-work-caption={Boolean(workTitle) || undefined}
      title={title} aria-current={selected ? "true" : undefined} disabled={busy} onClick={event => onOpen(event.currentTarget)}>
      {workTitle ? <span className="conv-history__labels">
        <span className="conv-history__work-title" title={workTitle}>{workTitle}</span>
        <HistoryTitle title={title} />
      </span> : <HistoryTitle title={title} />}
    </button>
    {actions && <div className="conv-history__actions">{actions}</div>}
  </div>;
}

export function ConversationDayRows({ rows, activeId, onOpen }: {
  rows: readonly { id: number; title: string; workTitle: string }[]; activeId?: number;
  onOpen: (id: number) => void;
}) {
  const rowsRef = useHistoryTitleMetrics(rows);
  return <div ref={rowsRef} className="conv-history__rows">
    {rows.map(row => <HistoryRow key={row.id} title={row.title} workTitle={row.workTitle} selected={row.id === activeId} onOpen={() => onOpen(row.id)} />)}
  </div>;
}

export function ConversationHistory({ rows, activeId, loading, error, busy, armedId, onOpen, onDelete, onShare, onRetry, onClose, hidden = false }: {
  rows: readonly ConversationHistoryRow[]; activeId?: number;
  loading: boolean; error?: string; busy: boolean; armedId: number | null; hidden?: boolean;
  onOpen: (id: number) => void; onDelete: (id: number) => void; onShare: (id: number) => void; onRetry: () => void; onClose: () => void;
}) {
  const rowsRef = useHistoryTitleMetrics(rows);
  return <div ref={rowsRef} className="conv-history__rows" hidden={hidden}>
    {error && <div role="alert" className="conv-history__status">{error} <button type="button" onClick={onRetry}>Retry</button></div>}
    {loading && !rows.length && <div className="conv-history__status">Loading conversations…</div>}
    {!loading && !error && !rows.length && <div className="conv-history__status">No conversations yet.</div>}
    {dateGroups(rows).map(([key, group]) => <section key={key} className="conv-history__group" aria-label={group.label}>
      <h3 className="conv-history__date">{group.label}</h3>
      {group.rows.map(row => <HistoryRow key={row.id} title={row.title} selected={row.id === activeId} armed={armedId === row.id} busy={busy}
        onOpen={trigger => {
          const history = trigger.closest(".conv-history");
          const overlay = history && getComputedStyle(history).getPropertyValue("--conv-history-overlay").trim() === "1";
          onOpen(row.id);
          if (overlay) onClose();
        }} actions={<>
          <PanelButton variant="icon" icon={armedId === row.id ? "trash-confirm" : "trash"} aria-label={armedId === row.id ? "Confirm delete" : "Delete conversation"} title="Delete" disabled={busy} onClick={() => onDelete(row.id)}/>
          <PanelButton variant="icon" icon="share" aria-label="Share conversation" title="Share" disabled={busy} onClick={() => onShare(row.id)}/>
        </>} />)}
    </section>)}
  </div>;
}
