import { useEffect, useRef, useState, type CSSProperties } from "react";
import { utcDay } from "../services/personalLibrary";
import type { ReadingDay } from "../services/profile";
import { PanelSection } from "../ui/panel";
import "./ReadingHeatmap.css";

const readingWeeks = 16;
const daysPerWeek = 7;
const shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const heatmapArrowStep: Record<string, number> = {
  ArrowUp: -1, ArrowDown: 1, ArrowLeft: -daysPerWeek, ArrowRight: daysPerWeek,
};

export function ReadingHeatmap({ server, personal = {}, onSelectDay, active }: {
  active: boolean;
  server: ReadingDay[];
  personal?: Record<string, number>;
  onSelectDay: (day: string) => void;
}) {
  const [hoveredDay, setHoveredDay] = useState<number>();
  const [focusedDay, setFocusedDay] = useState<number>();
  const grid = useRef<HTMLDivElement>(null);
  const [animation, setAnimation] = useState<"wave" | "ripple" | "sweep">();
  useEffect(() => {
    if (!active || !grid.current) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let interval: number | undefined;
    let finish: number | undefined;
    let next = 0;
    const patterns = ["wave", "ripple", "sweep"] as const;
    function stop() {
      window.clearInterval(interval);
      window.clearTimeout(finish);
      interval = undefined;
      setAnimation(undefined);
    }
    function reconcile() {
      if (!visible || document.hidden || motion.matches) { stop(); return; }
      if (interval !== undefined) return;
      interval = window.setInterval(() => {
        setAnimation(patterns[next++ % patterns.length]);
        finish = window.setTimeout(() => setAnimation(undefined), 2100);
      }, 20000);
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= 0.5;
      reconcile();
    }, { threshold: 0.5 });
    observer.observe(grid.current);
    document.addEventListener("visibilitychange", reconcile);
    motion.addEventListener("change", reconcile);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", reconcile);
      motion.removeEventListener("change", reconcile);
      stop();
    };
  }, [active]);
  const totals = new Map(server.map(({ day, count }) => [day, count]));
  for (const [day, count] of Object.entries(personal)) {
    totals.set(day, (totals.get(day) ?? 0) + count);
  }

  const today = new Date();
  const weekday = (today.getUTCDay() + 6) % daysPerWeek;
  const first = new Date(today);
  first.setUTCDate(first.getUTCDate() - weekday - (readingWeeks - 1) * daysPerWeek);
  const lastDay = (readingWeeks - 1) * daysPerWeek + weekday;
  const monthMarkers: { column: number; label: string }[] = [];
  const days = Array.from({ length: readingWeeks * daysPerWeek }, (_, index) => {
    const date = new Date(first);
    date.setUTCDate(date.getUTCDate() + index);
    if (index <= lastDay && date.getUTCDate() === 1) {
      monthMarkers.push({
        column: Math.floor(index / daysPerWeek),
        label: shortMonths[date.getUTCMonth()],
      });
    }
    const key = utcDay(date);
    return { key, count: totals.get(key) ?? 0 };
  });
  const displayDay = hoveredDay ?? focusedDay;
  const characters = new Map<number, string>();

  if (displayDay !== undefined) {
    const { key, count } = days[displayDay];
    const row = displayDay % daysPerWeek;
    const availableColumns = readingWeeks - (row > weekday ? 1 : 0);
    const column = Math.floor(displayDay / daysPerWeek);
    // Reserve the selected cell for its count, and spell the date around it.
    const start = Math.max(0, Math.min(availableColumns - 11, column - 5));
    const cells = Array.from({ length: 11 }, (_, offset) => (start + offset) * daysPerWeek + row)
      .filter((index) => index !== displayDay);
    Array.from(key).forEach((character, i) => characters.set(cells[i], character));
    characters.set(displayDay, String(count));
  }

  return (
    <PanelSection className="personal-heatmap" aria-label="Reading activity">
      <div className="personal-heatmap__months" aria-hidden="true">
        {monthMarkers.map(({ column, label }) => (
          <span key={`${column}-${label}`} className="personal-heatmap__month" style={{ gridColumn: column + 1 }}>
            {label}
          </span>
        ))}
      </div>
      <div
        ref={grid}
        className="personal-heatmap__grid"
        data-animation={displayDay === undefined ? animation : undefined}
        role="group"
        aria-label="Reading days"
        onPointerLeave={() => setHoveredDay(undefined)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocusedDay(undefined);
        }}
      >
        {days.map(({ key, count }, index) => index > lastDay ? (
          <span key={key} aria-hidden="true" onPointerEnter={() => setHoveredDay(undefined)} />
        ) : (
          <button
            type="button"
            key={key}
            className="personal-heatmap__day"
            data-level={Math.min(4, count)}
            data-day={index}
            style={animation ? { "--heatmap-delay": `${Math.round((animation === "ripple"
              ? Math.hypot(Math.floor(index / daysPerWeek) - 7.5, index % daysPerWeek - 3) * 95
              : animation === "sweep" ? (Math.floor(index / daysPerWeek) + index % daysPerWeek) * 48
              : Math.floor(index / daysPerWeek) * 70 + (index % daysPerWeek) * 25))}ms` } as CSSProperties : undefined}
            data-current={index === displayDay || undefined}
            aria-label={key + " · " + count + (count === 1 ? " reading session" : " reading sessions")}
            tabIndex={index === (focusedDay ?? lastDay) ? 0 : -1}
            onPointerEnter={() => setHoveredDay(index)}
            onFocus={() => setFocusedDay(index)}
            onClick={() => onSelectDay(key)}
            onKeyDown={(event) => {
              const step = heatmapArrowStep[event.key];
              if (!step) return;
              event.preventDefault();
              if ((step === -1 && index % daysPerWeek === 0) ||
                  (step === 1 && index % daysPerWeek === daysPerWeek - 1)) return;
              setHoveredDay(undefined);
              event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                `[data-day="${index + step}"]`,
              )?.focus();
            }}
          >
            <span aria-hidden="true">{characters.get(index)}</span>
          </button>
        ))}
      </div>
    </PanelSection>
  );
}
